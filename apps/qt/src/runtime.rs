//! The one Tokio runtime the app's network work runs on, started the first time it is needed.

use std::sync::OnceLock;
use tokio::runtime::Runtime;

pub fn runtime() -> &'static Runtime {
    static RUNTIME: OnceLock<Runtime> = OnceLock::new();
    RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("omp-net")
            .enable_all()
            .build()
            .expect("the network runtime starts")
    })
}
