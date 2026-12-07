//! Durable authenticated discovery receive path.
//!
//! Advertisement state is staged on a cloned table. The replay high-water mark
//! is committed durably before the staged advertisement becomes visible.

use std::collections::BTreeMap;

use crate::authenticated_discovery::{AuthenticationError, SignedAdvertisement};
use crate::discovery::{
    CachedAdvertisement, DirectNeighbor, DiscoveryTable, IngestResult, NodeKey,
};
use crate::replay_store::{ReplayStore, ReplayStoreError};

#[derive(Debug)]
pub enum DurableDiscoveryError {
    Authentication(AuthenticationError),
    ReplayStore(ReplayStoreError),
    Replay,
}

impl std::fmt::Display for DurableDiscoveryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Authentication(error) => write!(f, "authentication failed: {error:?}"),
            Self::ReplayStore(error) => write!(f, "replay store failed: {error}"),
            Self::Replay => write!(
                f,
                "advertisement sequence is not newer than persisted state"
            ),
        }
    }
}

impl std::error::Error for DurableDiscoveryError {}

/// Authenticated discovery with durable per-origin replay protection.
/// The replay file must be owned by one process and stored on trusted local
/// storage. It is not a multi-writer coordination mechanism.
pub struct DurableAuthenticatedDiscovery {
    local_node: NodeKey,
    table: DiscoveryTable,
    replay: ReplayStore,
    live_signed: BTreeMap<NodeKey, SignedAdvertisement>,
}

impl DurableAuthenticatedDiscovery {
    pub fn open(
        local_node: NodeKey,
        max_remote_entries: usize,
        replay_path: impl AsRef<std::path::Path>,
    ) -> Result<Self, ReplayStoreError> {
        Ok(Self {
            local_node,
            table: DiscoveryTable::new(local_node, max_remote_entries),
            replay: ReplayStore::open(replay_path, max_remote_entries)?,
            live_signed: BTreeMap::new(),
        })
    }

    pub fn ingest(
        &mut self,
        signed: SignedAdvertisement,
        learned_from: NodeKey,
        received_at_tick: u64,
    ) -> Result<IngestResult, DurableDiscoveryError> {
        signed
            .verify()
            .map_err(DurableDiscoveryError::Authentication)?;

        let origin = signed.advertisement.origin;
        let sequence = signed.advertisement.sequence;
        if origin == self.local_node {
            return Ok(IngestResult::Expired);
        }
        let signed_for_inventory = signed.clone();
        if self
            .replay
            .highest(&origin)
            .is_some_and(|highest| sequence <= highest)
        {
            return Err(DurableDiscoveryError::Replay);
        }

        // Stage cache changes first. A failed durable write leaves visible
        // discovery state unchanged.
        let mut staged = self.table.clone();
        staged.expire(received_at_tick);
        let result = staged.ingest(signed.advertisement, learned_from, received_at_tick);
        if result != IngestResult::Accepted {
            return Ok(result);
        }

        // Persist replay protection before publishing the staged cache.
        self.replay
            .advance(origin, sequence)
            .map_err(DurableDiscoveryError::ReplayStore)?;
        self.table = staged;
        self.live_signed.insert(origin, signed_for_inventory);
        Ok(result)
    }

    pub fn expire(&mut self, now_tick: u64) -> usize {
        let removed = self.table.expire(now_tick);
        let live_origins: std::collections::BTreeSet<NodeKey> = self
            .table
            .remote_advertisements()
            .map(|entry| entry.advertisement.origin)
            .collect();
        self.live_signed
            .retain(|origin, _| live_origins.contains(origin));
        removed
    }

    pub fn remote_advertisements(&self) -> impl Iterator<Item = &CachedAdvertisement> {
        self.table.remote_advertisements()
    }

    pub fn observe_neighbor(&mut self, neighbor: DirectNeighbor) {
        self.table.observe_neighbor(neighbor);
    }

    pub fn direct_neighbors(&self) -> impl Iterator<Item = &DirectNeighbor> {
        self.table.direct_neighbors()
    }

    pub fn highest_sequence(&self, origin: &NodeKey) -> Option<u64> {
        self.replay.highest(origin)
    }

    /// Persisted high-water marks, including origins whose live leases expired.
    pub fn known_sequences(&self) -> impl Iterator<Item = (NodeKey, u64)> + '_ {
        self.replay.known_sequences()
    }

    /// Original signed statements for currently live advertisements. Signatures
    /// are preserved; relays never need or receive origin private keys.
    pub fn live_signed_advertisements(&self) -> impl Iterator<Item = &SignedAdvertisement> {
        self.live_signed.values()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::authenticated_discovery::{node_key_from_public_key, SignedAdvertisement};
    use crate::discovery::{DiscoveryAdvertisement, ServiceHint};
    use ed25519_dalek::SigningKey;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn path() -> std::path::PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("phonecian-durable-discovery-{nonce}.bin"))
    }

    fn signed(seed: u8, sequence: u64, lease: u32) -> SignedAdvertisement {
        let key = SigningKey::from_bytes(&[seed; 32]);
        let public = key.verifying_key().to_bytes();
        SignedAdvertisement::sign(
            DiscoveryAdvertisement {
                origin: node_key_from_public_key(&public),
                sequence,
                lease_ticks: lease,
                services: vec![ServiceHint {
                    service_id: 1,
                    capacity_class: 1,
                }],
            },
            &key,
        )
        .unwrap()
    }

    #[test]
    fn replay_is_rejected_after_receiver_restarts() {
        let file = path();
        let local = NodeKey([1; 16]);
        let relay = NodeKey([2; 16]);
        {
            let mut receiver = DurableAuthenticatedDiscovery::open(local, 4, &file).unwrap();
            assert_eq!(
                receiver.ingest(signed(7, 8, 2), relay, 10).unwrap(),
                IngestResult::Accepted
            );
        }
        {
            let mut receiver = DurableAuthenticatedDiscovery::open(local, 4, &file).unwrap();
            assert!(matches!(
                receiver.ingest(signed(7, 8, 30), relay, 20),
                Err(DurableDiscoveryError::Replay)
            ));
            assert_eq!(
                receiver.ingest(signed(7, 9, 30), relay, 20).unwrap(),
                IngestResult::Accepted
            );
        }
        let _ = fs::remove_file(file);
    }

    #[test]
    fn durable_write_failure_does_not_publish_staged_advertisement() {
        let directory = path();
        fs::write(&directory, b"block parent path").unwrap();
        let child = directory.join("state.bin");
        let mut receiver =
            DurableAuthenticatedDiscovery::open(NodeKey([1; 16]), 4, &child).unwrap();
        assert!(matches!(
            receiver.ingest(signed(7, 1, 10), NodeKey([2; 16]), 0),
            Err(DurableDiscoveryError::ReplayStore(_))
        ));
        assert_eq!(receiver.remote_advertisements().count(), 0);
        let _ = fs::remove_file(directory);
    }
}
