//! Authenticated discovery advertisements.
//!
//! Ed25519 authenticates the origin and SHA-256 binds the public key to the
//! compact NodeKey. A signature proves key control and field integrity, not
//! reachability, service health, authorization, or benign behavior.

use std::collections::BTreeMap;
use std::path::Path;

use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use sha2::{Digest, Sha256};

use crate::discovery::{DiscoveryAdvertisement, DiscoveryTable, IngestResult, NodeKey};
use crate::replay_store::{ReplayStore, ReplayStoreError};

const DOMAIN: &[u8] = b"PHONECIAN-DISCOVERY-ADVERTISEMENT-V1";
const MAX_SERVICES: usize = 32;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignedAdvertisement {
    pub advertisement: DiscoveryAdvertisement,
    pub public_key: [u8; 32],
    pub signature: [u8; 64],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthenticationError {
    InvalidPublicKey,
    OriginKeyMismatch,
    InvalidServiceList,
    TooManyServices,
    InvalidSignature,
    Replay,
    ReplayStateFull,
}

#[derive(Debug)]
pub enum PersistentIngestError {
    Authentication(AuthenticationError),
    Storage(ReplayStoreError),
}

impl From<AuthenticationError> for PersistentIngestError {
    fn from(value: AuthenticationError) -> Self {
        Self::Authentication(value)
    }
}

impl From<ReplayStoreError> for PersistentIngestError {
    fn from(value: ReplayStoreError) -> Self {
        Self::Storage(value)
    }
}

pub fn node_key_from_public_key(public_key: &[u8; 32]) -> NodeKey {
    let digest = Sha256::digest(public_key);
    let mut short = [0u8; 16];
    short.copy_from_slice(&digest[..16]);
    NodeKey(short)
}

impl SignedAdvertisement {
    pub fn sign(
        advertisement: DiscoveryAdvertisement,
        signing_key: &SigningKey,
    ) -> Result<Self, AuthenticationError> {
        validate_advertisement(&advertisement)?;
        let public_key = signing_key.verifying_key().to_bytes();
        if node_key_from_public_key(&public_key) != advertisement.origin {
            return Err(AuthenticationError::OriginKeyMismatch);
        }
        let signature = signing_key
            .sign(&signing_bytes(&advertisement, &public_key))
            .to_bytes();
        Ok(Self {
            advertisement,
            public_key,
            signature,
        })
    }

    pub fn verify(&self) -> Result<(), AuthenticationError> {
        validate_advertisement(&self.advertisement)?;
        if node_key_from_public_key(&self.public_key) != self.advertisement.origin {
            return Err(AuthenticationError::OriginKeyMismatch);
        }
        let key = VerifyingKey::from_bytes(&self.public_key)
            .map_err(|_| AuthenticationError::InvalidPublicKey)?;
        key.verify(
            &signing_bytes(&self.advertisement, &self.public_key),
            &Signature::from_bytes(&self.signature),
        )
        .map_err(|_| AuthenticationError::InvalidSignature)
    }
}

fn validate_advertisement(
    advertisement: &DiscoveryAdvertisement,
) -> Result<(), AuthenticationError> {
    if advertisement.services.len() > MAX_SERVICES {
        return Err(AuthenticationError::TooManyServices);
    }
    if advertisement.lease_ticks == 0
        || advertisement
            .services
            .windows(2)
            .any(|pair| pair[0].service_id >= pair[1].service_id)
    {
        return Err(AuthenticationError::InvalidServiceList);
    }
    Ok(())
}

fn signing_bytes(advertisement: &DiscoveryAdvertisement, public_key: &[u8; 32]) -> Vec<u8> {
    let mut bytes =
        Vec::with_capacity(DOMAIN.len() + 32 + 16 + 8 + 4 + 1 + advertisement.services.len() * 3);
    bytes.extend_from_slice(DOMAIN);
    bytes.extend_from_slice(public_key);
    bytes.extend_from_slice(&advertisement.origin.0);
    bytes.extend_from_slice(&advertisement.sequence.to_le_bytes());
    bytes.extend_from_slice(&advertisement.lease_ticks.to_le_bytes());
    bytes.push(advertisement.services.len() as u8);
    for service in &advertisement.services {
        bytes.extend_from_slice(&service.service_id.to_le_bytes());
        bytes.push(service.capacity_class);
    }
    bytes
}

/// In-memory authenticated receiver. Replay protection lasts only for this
/// process lifetime; use PersistentAuthenticatedDiscovery for restart safety.
pub struct AuthenticatedDiscovery {
    table: DiscoveryTable,
    highest_sequence: BTreeMap<NodeKey, u64>,
    max_replay_entries: usize,
}

impl AuthenticatedDiscovery {
    pub fn new(local_node: NodeKey, max_remote_entries: usize) -> Self {
        Self {
            table: DiscoveryTable::new(local_node, max_remote_entries),
            highest_sequence: BTreeMap::new(),
            max_replay_entries: max_remote_entries,
        }
    }

    pub fn ingest(
        &mut self,
        signed: SignedAdvertisement,
        learned_from: NodeKey,
        received_at_tick: u64,
    ) -> Result<IngestResult, AuthenticationError> {
        signed.verify()?;
        let origin = signed.advertisement.origin;
        if self
            .highest_sequence
            .get(&origin)
            .is_some_and(|highest| signed.advertisement.sequence <= *highest)
        {
            return Err(AuthenticationError::Replay);
        }
        if !self.highest_sequence.contains_key(&origin)
            && self.highest_sequence.len() >= self.max_replay_entries
        {
            return Err(AuthenticationError::ReplayStateFull);
        }
        let sequence = signed.advertisement.sequence;
        let result = self
            .table
            .ingest(signed.advertisement, learned_from, received_at_tick);
        if result == IngestResult::Accepted {
            self.highest_sequence.insert(origin, sequence);
        }
        Ok(result)
    }

    pub fn expire(&mut self, now_tick: u64) -> usize {
        self.table.expire(now_tick)
    }

    pub fn remote_advertisements(
        &self,
    ) -> impl Iterator<Item = &crate::discovery::CachedAdvertisement> {
        self.table.remote_advertisements()
    }

    pub fn direct_neighbors(&self) -> impl Iterator<Item = &crate::discovery::DirectNeighbor> {
        self.table.direct_neighbors()
    }

    pub fn observe_neighbor(&mut self, neighbor: crate::discovery::DirectNeighbor) {
        self.table.observe_neighbor(neighbor);
    }
}

/// Restart-safe receiver. It must be the sole process writing the replay-store
/// path. High-water state is committed durably before the advertisement enters
/// the in-memory discovery table. A storage failure fails closed.
pub struct PersistentAuthenticatedDiscovery {
    local_node: NodeKey,
    table: DiscoveryTable,
    replay: ReplayStore,
}

impl PersistentAuthenticatedDiscovery {
    pub fn open(
        local_node: NodeKey,
        max_remote_entries: usize,
        replay_path: impl AsRef<Path>,
    ) -> Result<Self, ReplayStoreError> {
        Ok(Self {
            local_node,
            table: DiscoveryTable::new(local_node, max_remote_entries),
            replay: ReplayStore::open(replay_path, max_remote_entries)?,
        })
    }

    pub fn ingest(
        &mut self,
        signed: SignedAdvertisement,
        learned_from: NodeKey,
        received_at_tick: u64,
    ) -> Result<IngestResult, PersistentIngestError> {
        signed.verify()?;
        let origin = signed.advertisement.origin;
        let sequence = signed.advertisement.sequence;
        if origin == self.local_node {
            return Ok(IngestResult::Expired);
        }

        if self
            .replay
            .highest(&origin)
            .is_some_and(|highest| sequence <= highest)
        {
            return Err(PersistentIngestError::Authentication(
                AuthenticationError::Replay,
            ));
        }

        // Do not burn a sequence for a new origin when the bounded live table
        // cannot admit it. Expired entries are first removed using local ticks.
        self.table.expire(received_at_tick);
        let already_cached = self
            .table
            .remote_advertisements()
            .any(|entry| entry.advertisement.origin == origin);
        if !already_cached && self.table.remote_advertisements().count() >= self.replay_capacity() {
            return Ok(IngestResult::CapacityFull);
        }

        // Persist first. If disk fails, no remote advertisement is accepted.
        self.replay.advance(origin, sequence)?;
        Ok(self
            .table
            .ingest(signed.advertisement, learned_from, received_at_tick))
    }

    fn replay_capacity(&self) -> usize {
        // ReplayStore and live cache are opened with the same configured bound.
        // This value is represented by the store's capacity through its API.
        self.replay.capacity()
    }

    pub fn expire(&mut self, now_tick: u64) -> usize {
        self.table.expire(now_tick)
    }

    pub fn remote_advertisements(
        &self,
    ) -> impl Iterator<Item = &crate::discovery::CachedAdvertisement> {
        self.table.remote_advertisements()
    }

    pub fn observe_neighbor(&mut self, neighbor: crate::discovery::DirectNeighbor) {
        self.table.observe_neighbor(neighbor);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::discovery::ServiceHint;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn signing_key(seed: u8) -> SigningKey {
        SigningKey::from_bytes(&[seed; 32])
    }

    fn signed(origin_key: &SigningKey, sequence: u64, lease_ticks: u32) -> SignedAdvertisement {
        let public_key = origin_key.verifying_key().to_bytes();
        let advertisement = DiscoveryAdvertisement {
            origin: node_key_from_public_key(&public_key),
            sequence,
            lease_ticks,
            services: vec![
                ServiceHint {
                    service_id: 7,
                    capacity_class: 2,
                },
                ServiceHint {
                    service_id: 9,
                    capacity_class: 1,
                },
            ],
        };
        SignedAdvertisement::sign(advertisement, origin_key).unwrap()
    }

    fn temp_path() -> std::path::PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("phonecian-auth-discovery-{nonce}.bin"))
    }

    #[test]
    fn valid_signature_and_origin_binding_verify() {
        assert!(signed(&signing_key(7), 1, 20).verify().is_ok());
    }

    #[test]
    fn tampering_with_signed_fields_is_rejected() {
        let mut packet = signed(&signing_key(7), 1, 20);
        packet.advertisement.services[0].capacity_class ^= 1;
        assert_eq!(packet.verify(), Err(AuthenticationError::InvalidSignature));
    }

    #[test]
    fn public_key_cannot_claim_another_nodes_identity() {
        let mut packet = signed(&signing_key(7), 1, 20);
        packet.public_key = signing_key(8).verifying_key().to_bytes();
        assert_eq!(packet.verify(), Err(AuthenticationError::OriginKeyMismatch));
    }

    #[test]
    fn sequence_high_water_mark_survives_lease_expiry_in_memory_receiver() {
        let origin = signing_key(7);
        let mut receiver = AuthenticatedDiscovery::new(NodeKey([1; 16]), 4);
        let relay = NodeKey([2; 16]);
        assert_eq!(
            receiver.ingest(signed(&origin, 4, 2), relay, 5),
            Ok(IngestResult::Accepted)
        );
        assert_eq!(receiver.expire(7), 1);
        assert_eq!(
            receiver.ingest(signed(&origin, 4, 20), relay, 8),
            Err(AuthenticationError::Replay)
        );
        assert_eq!(
            receiver.ingest(signed(&origin, 5, 20), relay, 8),
            Ok(IngestResult::Accepted)
        );
    }

    #[test]
    fn invalid_service_order_is_rejected() {
        let key = signing_key(7);
        let origin = node_key_from_public_key(&key.verifying_key().to_bytes());
        let advertisement = DiscoveryAdvertisement {
            origin,
            sequence: 1,
            lease_ticks: 10,
            services: vec![
                ServiceHint {
                    service_id: 9,
                    capacity_class: 1,
                },
                ServiceHint {
                    service_id: 7,
                    capacity_class: 1,
                },
            ],
        };
        assert_eq!(
            SignedAdvertisement::sign(advertisement, &key).err(),
            Some(AuthenticationError::InvalidServiceList)
        );
    }

    #[test]
    fn persistent_receiver_rejects_replay_after_reopen() {
        let path = temp_path();
        let origin = signing_key(7);
        let relay = NodeKey([2; 16]);
        let local = NodeKey([1; 16]);
        {
            let mut receiver = PersistentAuthenticatedDiscovery::open(local, 4, &path).unwrap();
            assert!(matches!(
                receiver.ingest(signed(&origin, 10, 2), relay, 5),
                Ok(IngestResult::Accepted)
            ));
        }
        {
            let mut receiver = PersistentAuthenticatedDiscovery::open(local, 4, &path).unwrap();
            assert_eq!(
                receiver
                    .ingest(signed(&origin, 10, 20), relay, 8)
                    .err()
                    .map(|e| matches!(
                        e,
                        PersistentIngestError::Authentication(AuthenticationError::Replay)
                    )),
                Some(true)
            );
            assert!(matches!(
                receiver.ingest(signed(&origin, 11, 20), relay, 8),
                Ok(IngestResult::Accepted)
            ));
        }
        let _ = fs::remove_file(path);
    }
}
