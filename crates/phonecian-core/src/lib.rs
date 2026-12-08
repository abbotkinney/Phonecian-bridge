//! Phonecian protocol primitives.
//!
//! Wire parsing remains separate from authenticated discovery state. Cryptographic
//! constructions use established libraries and are not a substitute for review.

pub mod advertisement_transfer;
pub mod anti_entropy;
pub mod authenticated_discovery;
pub mod discovery;
pub mod durable_discovery;
pub mod evidence;
pub mod inventory_protocol;
pub mod inventory_session;
pub mod ip_adapter;
pub mod peer_exchange;
pub mod replay_store;
pub mod resource;
pub mod time;
