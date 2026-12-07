use bridge_sim::{Envelope, EvidenceKind, Network, NodeId, Provenance};

fn main() {
    let mut network = Network::test_topology();

    let message = Envelope {
        id: 1001,
        origin: NodeId::A,
        destination: NodeId::B,
        route: vec![NodeId::A, NodeId::RelayR, NodeId::B],
        route_index: 0,
        payload: b"machine status: nominal".to_vec(),
        expires_at: 30,
        max_bytes: 64,
        evidence: EvidenceKind::Observed,
        provenance: vec![Provenance {
            node: NodeId::A,
            action: "sampled",
            source_class: "digital-node",
        }],
    };

    network.inject(message).expect("initial message should fit");
    network.run_ticks(3);

    println!(
        "tick {}: message is waiting at constrained relay",
        network.tick
    );
    println!("queued messages/bytes: {:?}", network.queue_totals());

    network.set_link(NodeId::RelayR, NodeId::B, true);
    network.run_ticks(3);

    println!(
        "tick {}: delivered = {}",
        network.tick,
        network.is_delivered(1001)
    );
    if let Some(received) = network.delivered_message(1001) {
        println!("payload: {}", String::from_utf8_lossy(&received.payload));
        println!("provenance hops: {}", received.provenance.len());
    }
}
