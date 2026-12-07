//! Phonecian protocol primitives.
//!
//! Wire parsing remains separate from authenticated discovery state. Cryptographic
//! constructions use established libraries and are not a substitute for review.

pub mod authenticated_discovery;
pub mod discovery;
pub mod evidence;
pub mod replay_store;
pub mod resource;
pub mod time;
