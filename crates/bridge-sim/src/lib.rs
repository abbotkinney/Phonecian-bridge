//! Deterministic, in-memory network testbed.
//! This models bounded custody queues and intermittent links; it is not a
//! production transport, cryptographic protocol, or RF implementation.

use std::collections::{BTreeMap, BTreeSet, VecDeque};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum NodeId {
    A,
    B,
    C,
    GatewayG,
    RelayR,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NodeRole {
    Endpoint,
    Archive,
    AnalogGateway,
    ConstrainedRelay,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EvidenceKind {
    Observed,
    Reported,
    Inferred,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NeighborAdvertisement {
    pub peer: NodeId,
    pub role: NodeRole,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServiceAdvertisement {
    pub provider: NodeId,
    pub service: &'static str,
    pub role: NodeRole,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Provenance {
    pub node: NodeId,
    pub action: &'static str,
    pub source_class: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Envelope {
    pub id: u64,
    pub origin: NodeId,
    pub destination: NodeId,
    pub route: Vec<NodeId>,
    pub route_index: usize,
    pub payload: Vec<u8>,
    pub expires_at: u64,
    pub max_bytes: usize,
    pub evidence: EvidenceKind,
    pub provenance: Vec<Provenance>,
}

impl Envelope {
    pub fn size_bytes(&self) -> usize {
        self.payload.len()
    }
}

#[derive(Debug, Clone)]
pub struct Node {
    pub id: NodeId,
    pub role: NodeRole,
    pub queue_limit_bytes: usize,
    pub archive_limit_bytes: usize,
    queue_bytes: usize,
    archive_bytes: usize,
    queue: VecDeque<Envelope>,
    archive: Vec<Envelope>,
    seen: BTreeSet<u64>,
}

impl Node {
    fn new(
        id: NodeId,
        role: NodeRole,
        queue_limit_bytes: usize,
        archive_limit_bytes: usize,
    ) -> Self {
        Self {
            id,
            role,
            queue_limit_bytes,
            archive_limit_bytes,
            queue_bytes: 0,
            archive_bytes: 0,
            queue: VecDeque::new(),
            archive: Vec::new(),
            seen: BTreeSet::new(),
        }
    }

    pub fn queued_messages(&self) -> usize {
        self.queue.len()
    }

    pub fn queued_bytes(&self) -> usize {
        self.queue_bytes
    }

    pub fn archived_messages(&self) -> usize {
        self.archive.len()
    }

    pub fn archived_bytes(&self) -> usize {
        self.archive_bytes
    }

    fn enqueue(&mut self, envelope: Envelope) -> Result<(), SimError> {
        if self.seen.contains(&envelope.id) {
            return Err(SimError::Duplicate(envelope.id));
        }
        if envelope.size_bytes() > envelope.max_bytes {
            return Err(SimError::MessageBudgetExceeded {
                id: envelope.id,
                size: envelope.size_bytes(),
                budget: envelope.max_bytes,
            });
        }
        if self.queue_bytes + envelope.size_bytes() > self.queue_limit_bytes {
            return Err(SimError::QueueFull(self.id));
        }
        self.seen.insert(envelope.id);
        self.queue_bytes += envelope.size_bytes();
        self.queue.push_back(envelope);
        Ok(())
    }

    fn push_front(&mut self, envelope: Envelope) {
        self.queue_bytes += envelope.size_bytes();
        self.queue.push_front(envelope);
    }

    fn pop_front(&mut self) -> Option<Envelope> {
        let envelope = self.queue.pop_front()?;
        self.queue_bytes -= envelope.size_bytes();
        Some(envelope)
    }

    fn archive(&mut self, envelope: Envelope) -> Result<(), Envelope> {
        if self.archive_bytes + envelope.size_bytes() > self.archive_limit_bytes {
            return Err(envelope);
        }
        self.archive_bytes += envelope.size_bytes();
        self.archive.push(envelope);
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SimError {
    UnknownNode(NodeId),
    InvalidRoute,
    MessageBudgetExceeded { id: u64, size: usize, budget: usize },
    QueueFull(NodeId),
    Duplicate(u64),
    NoRoute { from: NodeId, to: NodeId },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SimEvent {
    Enqueued {
        node: NodeId,
        message: u64,
    },
    Forwarded {
        from: NodeId,
        to: NodeId,
        message: u64,
    },
    Delivered {
        node: NodeId,
        message: u64,
    },
    Archived {
        node: NodeId,
        message: u64,
    },
    WaitingForLink {
        node: NodeId,
        next: NodeId,
        message: u64,
    },
    RouteRepaired {
        node: NodeId,
        message: u64,
        previous_next: NodeId,
        new_route: Vec<NodeId>,
    },
    WaitingForRoute {
        node: NodeId,
        destination: NodeId,
        message: u64,
    },
    Expired {
        node: NodeId,
        message: u64,
    },
    ArchiveFull {
        node: NodeId,
        message: u64,
    },
    Rejected {
        node: NodeId,
        message: u64,
        reason: SimError,
    },
}

#[derive(Debug)]
pub struct Network {
    pub tick: u64,
    nodes: BTreeMap<NodeId, Node>,
    links: BTreeSet<(NodeId, NodeId)>,
    pub events: Vec<SimEvent>,
    delivered: BTreeMap<u64, Envelope>,
}

impl Network {
    pub fn test_topology() -> Self {
        let mut nodes = BTreeMap::new();
        nodes.insert(NodeId::A, Node::new(NodeId::A, NodeRole::Endpoint, 256, 0));
        nodes.insert(NodeId::B, Node::new(NodeId::B, NodeRole::Endpoint, 256, 0));
        nodes.insert(
            NodeId::C,
            Node::new(NodeId::C, NodeRole::Archive, 256, 1024),
        );
        nodes.insert(
            NodeId::GatewayG,
            Node::new(NodeId::GatewayG, NodeRole::AnalogGateway, 128, 0),
        );
        nodes.insert(
            NodeId::RelayR,
            Node::new(NodeId::RelayR, NodeRole::ConstrainedRelay, 64, 0),
        );

        let mut network = Self {
            tick: 0,
            nodes,
            links: BTreeSet::new(),
            events: Vec::new(),
            delivered: BTreeMap::new(),
        };
        network.set_link(NodeId::A, NodeId::RelayR, true);
        network.set_link(NodeId::GatewayG, NodeId::C, true);
        // Alternate path: A -> G -> C -> B. It remains available if R fails.
        network.set_link(NodeId::A, NodeId::GatewayG, true);
        network.set_link(NodeId::RelayR, NodeId::GatewayG, true);
        network.set_link(NodeId::C, NodeId::B, true);
        network
    }

    pub fn set_link(&mut self, a: NodeId, b: NodeId, available: bool) {
        let key = ordered_link(a, b);
        if available {
            self.links.insert(key);
        } else {
            self.links.remove(&key);
        }
    }

    pub fn link_available(&self, a: NodeId, b: NodeId) -> bool {
        self.links.contains(&ordered_link(a, b))
    }

    pub fn node(&self, id: NodeId) -> Option<&Node> {
        self.nodes.get(&id)
    }

    /// Configure an archive quota for deterministic tests and simulations.
    pub fn set_archive_limit(&mut self, id: NodeId, bytes: usize) -> Result<(), SimError> {
        let node = self.nodes.get_mut(&id).ok_or(SimError::UnknownNode(id))?;
        if node.role != NodeRole::Archive || bytes < node.archive_bytes {
            return Err(SimError::InvalidRoute);
        }
        node.archive_limit_bytes = bytes;
        Ok(())
    }

    pub fn is_delivered(&self, id: u64) -> bool {
        self.delivered.contains_key(&id)
    }

    pub fn delivered_message(&self, id: u64) -> Option<&Envelope> {
        self.delivered.get(&id)
    }

    /// Discover the shortest currently available route using deterministic BFS.
    /// Equal-length choices are resolved by NodeId ordering, not timing.
    pub fn discover_route(&self, from: NodeId, to: NodeId) -> Result<Vec<NodeId>, SimError> {
        if !self.nodes.contains_key(&from) {
            return Err(SimError::UnknownNode(from));
        }
        if !self.nodes.contains_key(&to) {
            return Err(SimError::UnknownNode(to));
        }
        if from == to {
            return Ok(vec![from]);
        }

        let mut frontier = VecDeque::from([from]);
        let mut parent: BTreeMap<NodeId, Option<NodeId>> = BTreeMap::new();
        parent.insert(from, None);

        while let Some(current) = frontier.pop_front() {
            for candidate in self.nodes.keys().copied() {
                if parent.contains_key(&candidate) || !self.link_available(current, candidate) {
                    continue;
                }
                parent.insert(candidate, Some(current));
                if candidate == to {
                    let mut route = vec![to];
                    let mut cursor = to;
                    while let Some(Some(previous)) = parent.get(&cursor) {
                        route.push(*previous);
                        cursor = *previous;
                    }
                    route.reverse();
                    return Ok(route);
                }
                frontier.push_back(candidate);
            }
        }

        Err(SimError::NoRoute { from, to })
    }

    /// Return directly connected peers, independent of reachable services.
    pub fn discover_neighbors(&self, from: NodeId) -> Result<Vec<NeighborAdvertisement>, SimError> {
        if !self.nodes.contains_key(&from) {
            return Err(SimError::UnknownNode(from));
        }
        Ok(self
            .nodes
            .values()
            .filter(|peer| peer.id != from && self.link_available(from, peer.id))
            .map(|peer| NeighborAdvertisement {
                peer: peer.id,
                role: peer.role,
            })
            .collect())
    }

    /// Discover role-derived services only on nodes currently reachable by a path.
    pub fn discover_services(&self, from: NodeId) -> Result<Vec<ServiceAdvertisement>, SimError> {
        if !self.nodes.contains_key(&from) {
            return Err(SimError::UnknownNode(from));
        }
        let mut out = Vec::new();
        for node in self.nodes.values() {
            if node.id == from || self.discover_route(from, node.id).is_err() {
                continue;
            }
            let service = match node.role {
                NodeRole::Endpoint => "endpoint-messaging",
                NodeRole::Archive => "durable-archive",
                NodeRole::AnalogGateway => "analog-translation",
                NodeRole::ConstrainedRelay => "bounded-store-forward",
            };
            out.push(ServiceAdvertisement {
                provider: node.id,
                service,
                role: node.role,
            });
        }
        Ok(out)
    }

    fn discover_route_avoiding(
        &self,
        from: NodeId,
        to: NodeId,
        forbidden: &BTreeSet<NodeId>,
    ) -> Result<Vec<NodeId>, SimError> {
        if !self.nodes.contains_key(&from) {
            return Err(SimError::UnknownNode(from));
        }
        if !self.nodes.contains_key(&to) {
            return Err(SimError::UnknownNode(to));
        }
        if from == to {
            return Ok(vec![from]);
        }
        let mut queue = VecDeque::from([from]);
        let mut parent: BTreeMap<NodeId, Option<NodeId>> = BTreeMap::new();
        parent.insert(from, None);
        while let Some(current) = queue.pop_front() {
            for candidate in self.nodes.keys().copied() {
                if parent.contains_key(&candidate)
                    || (forbidden.contains(&candidate) && candidate != to)
                    || !self.link_available(current, candidate)
                {
                    continue;
                }
                parent.insert(candidate, Some(current));
                if candidate == to {
                    let mut path = vec![to];
                    let mut cursor = to;
                    while let Some(Some(previous)) = parent.get(&cursor) {
                        path.push(*previous);
                        cursor = *previous;
                    }
                    path.reverse();
                    return Ok(path);
                }
                queue.push_back(candidate);
            }
        }
        Err(SimError::NoRoute { from, to })
    }

    /// Fill the route from current link discovery, then enqueue the message.
    /// This chooses a route at injection time; per-hop repair is a later phase.
    pub fn inject_discovered(&mut self, mut envelope: Envelope) -> Result<Vec<NodeId>, SimError> {
        let route = self.discover_route(envelope.origin, envelope.destination)?;
        envelope.route = route.clone();
        envelope.route_index = 0;
        self.inject(envelope)?;
        Ok(route)
    }

    pub fn inject(&mut self, envelope: Envelope) -> Result<(), SimError> {
        validate_route(&envelope)?;
        let origin = envelope.origin;
        let id = envelope.id;
        let node = self
            .nodes
            .get_mut(&origin)
            .ok_or(SimError::UnknownNode(origin))?;
        node.enqueue(envelope)?;
        self.events.push(SimEvent::Enqueued {
            node: origin,
            message: id,
        });
        Ok(())
    }

    /// Advance one deterministic simulation tick. Each node processes only
    /// the queue length it had at the start of this tick, preventing a message
    /// from traversing an arbitrary number of hops in one tick.
    pub fn step(&mut self) {
        self.tick += 1;
        let ids: Vec<NodeId> = self.nodes.keys().copied().collect();

        for id in ids {
            let count = self.nodes.get(&id).map_or(0, |n| n.queue.len());
            for _ in 0..count {
                let Some(mut envelope) = self.nodes.get_mut(&id).and_then(Node::pop_front) else {
                    break;
                };

                if self.tick > envelope.expires_at {
                    self.events.push(SimEvent::Expired {
                        node: id,
                        message: envelope.id,
                    });
                    continue;
                }

                if id == envelope.destination {
                    let is_archive = self
                        .nodes
                        .get(&id)
                        .is_some_and(|n| n.role == NodeRole::Archive);
                    if is_archive {
                        match self
                            .nodes
                            .get_mut(&id)
                            .expect("known node")
                            .archive(envelope.clone())
                        {
                            Ok(()) => {
                                self.events.push(SimEvent::Archived {
                                    node: id,
                                    message: envelope.id,
                                });
                                self.events.push(SimEvent::Delivered {
                                    node: id,
                                    message: envelope.id,
                                });
                                self.delivered.insert(envelope.id, envelope);
                            }
                            Err(returned) => {
                                self.events.push(SimEvent::ArchiveFull {
                                    node: id,
                                    message: returned.id,
                                });
                                self.nodes
                                    .get_mut(&id)
                                    .expect("known node")
                                    .push_front(returned);
                            }
                        }
                    } else {
                        self.events.push(SimEvent::Delivered {
                            node: id,
                            message: envelope.id,
                        });
                        self.delivered.insert(envelope.id, envelope);
                    }
                    continue;
                }

                let mut next_index = envelope.route_index + 1;
                let Some(mut next) = envelope.route.get(next_index).copied() else {
                    self.events.push(SimEvent::Rejected {
                        node: id,
                        message: envelope.id,
                        reason: SimError::InvalidRoute,
                    });
                    continue;
                };
                if !self.link_available(id, next) {
                    let previous_next = next;
                    let forbidden: BTreeSet<NodeId> = envelope
                        .provenance
                        .iter()
                        .map(|hop| hop.node)
                        .filter(|visited| *visited != id && *visited != envelope.destination)
                        .collect();
                    match self.discover_route_avoiding(id, envelope.destination, &forbidden) {
                        Ok(route) if route.len() > 1 => {
                            self.events.push(SimEvent::RouteRepaired {
                                node: id,
                                message: envelope.id,
                                previous_next,
                                new_route: route.clone(),
                            });
                            envelope.route = route;
                            envelope.route_index = 0;
                            next_index = 1;
                            next = envelope.route[next_index];
                        }
                        _ => {
                            self.events.push(SimEvent::WaitingForLink {
                                node: id,
                                next: previous_next,
                                message: envelope.id,
                            });
                            self.events.push(SimEvent::WaitingForRoute {
                                node: id,
                                destination: envelope.destination,
                                message: envelope.id,
                            });
                            self.nodes
                                .get_mut(&id)
                                .expect("known node")
                                .push_front(envelope);
                            continue;
                        }
                    }
                }

                envelope.provenance.push(Provenance {
                    node: id,
                    action: "forwarded",
                    source_class: if id == NodeId::GatewayG {
                        "gateway-mediated"
                    } else {
                        "digital-node"
                    },
                });
                envelope.route_index = next_index;

                match self
                    .nodes
                    .get_mut(&next)
                    .expect("route node exists")
                    .enqueue(envelope.clone())
                {
                    Ok(()) => self.events.push(SimEvent::Forwarded {
                        from: id,
                        to: next,
                        message: envelope.id,
                    }),
                    Err(reason) => {
                        self.events.push(SimEvent::Rejected {
                            node: next,
                            message: envelope.id,
                            reason,
                        });
                        self.nodes
                            .get_mut(&id)
                            .expect("known node")
                            .push_front(envelope);
                    }
                }
            }
        }
    }

    pub fn run_ticks(&mut self, count: usize) {
        for _ in 0..count {
            self.step();
        }
    }

    pub fn queue_totals(&self) -> (usize, usize) {
        self.nodes.values().fold((0, 0), |(messages, bytes), node| {
            (
                messages + node.queued_messages(),
                bytes + node.queued_bytes(),
            )
        })
    }

    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    /// Simulate a legacy/analog measurement entering through gateway G.
    /// The origin is explicitly the gateway; the analog source is provenance,
    /// not a cryptographically authenticated Phonecian endpoint.
    pub fn inject_analog_observation(
        &mut self,
        id: u64,
        legacy_source: &'static str,
        payload: &[u8],
        expires_at: u64,
    ) -> Result<(), SimError> {
        let envelope = Envelope {
            id,
            origin: NodeId::GatewayG,
            destination: NodeId::C,
            route: vec![NodeId::GatewayG, NodeId::C],
            route_index: 0,
            payload: payload.to_vec(),
            expires_at,
            max_bytes: 64,
            evidence: EvidenceKind::Observed,
            provenance: vec![Provenance {
                node: NodeId::GatewayG,
                action: "decoded-observation",
                source_class: legacy_source,
            }],
        };
        self.inject(envelope)
    }
}

fn ordered_link(a: NodeId, b: NodeId) -> (NodeId, NodeId) {
    if a <= b {
        (a, b)
    } else {
        (b, a)
    }
}

fn validate_route(envelope: &Envelope) -> Result<(), SimError> {
    if envelope.route.first() != Some(&envelope.origin)
        || envelope.route.last() != Some(&envelope.destination)
        || envelope.route.get(envelope.route_index) != Some(&envelope.origin)
    {
        return Err(SimError::InvalidRoute);
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VersionedValue {
    pub value: Vec<u8>,
    pub logical_time: u64,
    pub origin: NodeId,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SharedState {
    entries: BTreeMap<String, VersionedValue>,
}

impl SharedState {
    pub fn write(
        &mut self,
        key: impl Into<String>,
        value: Vec<u8>,
        logical_time: u64,
        origin: NodeId,
    ) {
        let key = key.into();
        let incoming = VersionedValue {
            value,
            logical_time,
            origin,
        };
        match self.entries.get(&key) {
            Some(current) if version_order(current) >= version_order(&incoming) => {}
            _ => {
                self.entries.insert(key, incoming);
            }
        }
    }

    pub fn merge(&mut self, other: &Self) {
        for (key, value) in &other.entries {
            self.write(
                key.clone(),
                value.value.clone(),
                value.logical_time,
                value.origin,
            );
        }
    }

    pub fn get(&self, key: &str) -> Option<&VersionedValue> {
        self.entries.get(key)
    }
}

fn version_order(value: &VersionedValue) -> (u64, NodeId) {
    (value.logical_time, value.origin)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(id: u64, route: Vec<NodeId>, payload: &[u8], expires_at: u64) -> Envelope {
        Envelope {
            id,
            origin: route[0],
            destination: *route.last().unwrap(),
            route,
            route_index: 0,
            payload: payload.to_vec(),
            expires_at,
            max_bytes: 64,
            evidence: EvidenceKind::Reported,
            provenance: vec![],
        }
    }

    #[test]
    fn message_waits_at_relay_during_partition_then_arrives() {
        let mut net = Network::test_topology();
        net.inject(message(
            1,
            vec![NodeId::A, NodeId::RelayR, NodeId::B],
            b"hello",
            20,
        ))
        .unwrap();
        net.set_link(NodeId::RelayR, NodeId::GatewayG, false);
        net.run_ticks(3);
        assert!(!net.is_delivered(1));
        assert_eq!(net.node(NodeId::RelayR).unwrap().queued_messages(), 1);

        net.set_link(NodeId::RelayR, NodeId::B, true);
        net.run_ticks(3);
        assert!(net.is_delivered(1));
        assert_eq!(net.delivered_message(1).unwrap().payload, b"hello");
    }

    #[test]
    fn discovers_alternate_route_when_constrained_relay_disappears() {
        let mut net = Network::test_topology();
        net.set_link(NodeId::A, NodeId::RelayR, false);

        let envelope = message(90, vec![NodeId::A, NodeId::B], b"rerouted", 30);
        let route = net.inject_discovered(envelope).unwrap();
        assert_eq!(
            route,
            vec![NodeId::A, NodeId::GatewayG, NodeId::C, NodeId::B]
        );

        net.run_ticks(8);
        assert!(net.is_delivered(90));
        let received = net.delivered_message(90).unwrap();
        assert_eq!(received.route, route);
        assert!(received
            .provenance
            .iter()
            .any(|hop| hop.node == NodeId::GatewayG));
    }

    #[test]
    fn discovery_reports_no_route_when_all_paths_are_cut() {
        let mut net = Network::test_topology();
        net.set_link(NodeId::A, NodeId::RelayR, false);
        net.set_link(NodeId::A, NodeId::GatewayG, false);
        assert_eq!(
            net.discover_route(NodeId::A, NodeId::B),
            Err(SimError::NoRoute {
                from: NodeId::A,
                to: NodeId::B
            })
        );
    }

    #[test]
    fn neighbor_and_service_discovery_are_distinct() {
        let net = Network::test_topology();
        let neighbors = net.discover_neighbors(NodeId::A).unwrap();
        assert_eq!(neighbors.len(), 2);
        assert!(neighbors.iter().any(|n| n.peer == NodeId::RelayR));
        assert!(neighbors.iter().any(|n| n.peer == NodeId::GatewayG));
        let services = net.discover_services(NodeId::A).unwrap();
        assert!(services
            .iter()
            .any(|s| s.provider == NodeId::C && s.service == "durable-archive"));
        assert!(services
            .iter()
            .any(|s| s.provider == NodeId::B && s.service == "endpoint-messaging"));
    }

    #[test]
    fn reroutes_in_flight_when_next_hop_disappears() {
        let mut net = Network::test_topology();
        net.inject(message(
            91,
            vec![NodeId::A, NodeId::RelayR, NodeId::B],
            b"live-reroute",
            30,
        ))
        .unwrap();
        net.step();
        net.set_link(NodeId::RelayR, NodeId::B, false);
        net.set_link(NodeId::RelayR, NodeId::A, false);
        net.run_ticks(8);
        assert!(net.is_delivered(91));
        assert!(net.events.iter().any(|event| matches!(
            event,
            SimEvent::RouteRepaired {
                node: NodeId::RelayR,
                message: 91,
                ..
            }
        )));
        assert_eq!(
            net.delivered_message(91).unwrap().route,
            vec![NodeId::RelayR, NodeId::GatewayG, NodeId::C, NodeId::B]
        );
    }

    #[test]
    fn queues_are_bounded_and_oversized_messages_rejected() {
        let mut net = Network::test_topology();
        let mut too_large = message(2, vec![NodeId::A, NodeId::RelayR], &[0; 65], 20);
        too_large.max_bytes = 64;
        assert!(matches!(
            net.inject(too_large),
            Err(SimError::MessageBudgetExceeded { .. })
        ));

        for id in 3..7 {
            net.inject(message(id, vec![NodeId::A, NodeId::RelayR], &[0; 64], 20))
                .unwrap();
        }
        let second = message(7, vec![NodeId::A, NodeId::RelayR], b"x", 20);
        assert_eq!(net.inject(second), Err(SimError::QueueFull(NodeId::A)));
        assert!(
            net.node(NodeId::A).unwrap().queued_bytes()
                <= net.node(NodeId::A).unwrap().queue_limit_bytes
        );
    }

    #[test]
    fn duplicate_message_id_is_rejected_at_a_node() {
        let mut net = Network::test_topology();
        net.inject(message(5, vec![NodeId::A, NodeId::RelayR], b"one", 20))
            .unwrap();
        assert_eq!(
            net.inject(message(5, vec![NodeId::A, NodeId::RelayR], b"two", 20)),
            Err(SimError::Duplicate(5))
        );
    }

    #[test]
    fn expired_message_is_not_forwarded() {
        let mut net = Network::test_topology();
        net.inject(message(
            6,
            vec![NodeId::A, NodeId::RelayR, NodeId::B],
            b"old",
            0,
        ))
        .unwrap();
        net.step();
        assert!(!net.is_delivered(6));
        assert!(net
            .events
            .iter()
            .any(|e| matches!(e, SimEvent::Expired { message: 6, .. })));
    }

    #[test]
    fn analog_observation_preserves_gateway_provenance() {
        let mut net = Network::test_topology();
        net.inject_analog_observation(7, "legacy-radio-sensor", b"temp=23.4", 10)
            .unwrap();
        net.run_ticks(3);
        let delivered = net.delivered_message(7).unwrap();
        assert_eq!(delivered.origin, NodeId::GatewayG);
        assert_eq!(delivered.evidence, EvidenceKind::Observed);
        assert_eq!(delivered.provenance[0].source_class, "legacy-radio-sensor");
        assert_eq!(net.node(NodeId::C).unwrap().archived_messages(), 1);
    }

    #[test]
    fn archive_quota_is_enforced() {
        let mut net = Network::test_topology();
        let payload = vec![1; 64];
        net.set_archive_limit(NodeId::C, 32).unwrap();
        net.inject(message(8, vec![NodeId::A, NodeId::C], &payload, 20))
            .unwrap();
        net.set_link(NodeId::A, NodeId::C, true);
        net.run_ticks(3);
        assert!(!net.is_delivered(8));
        assert_eq!(net.node(NodeId::C).unwrap().archived_bytes(), 0);
        assert_eq!(net.node(NodeId::C).unwrap().queued_messages(), 1);
        assert!(net
            .events
            .iter()
            .any(|e| matches!(e, SimEvent::ArchiveFull { message: 8, .. })));
    }

    #[test]
    fn shared_state_merge_is_deterministic_without_wall_clock() {
        let mut left = SharedState::default();
        let mut right = SharedState::default();
        left.write("plan", b"left".to_vec(), 4, NodeId::A);
        right.write("plan", b"right".to_vec(), 4, NodeId::B);

        let mut merged_lr = left.clone();
        merged_lr.merge(&right);
        let mut merged_rl = right;
        merged_rl.merge(&left);
        assert_eq!(merged_lr, merged_rl);
        assert_eq!(merged_lr.get("plan").unwrap().value, b"right");
    }
}
