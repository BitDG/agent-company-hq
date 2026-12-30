// [只读对账 CLI] 输出 Rust 采集引擎实时 JSON 快照或白名单文档，用于与 Python 1:1 自动化对账

use std::env;

use agent_company_hq_lib::collector::CompanyDataCollector;

fn main() {
    let args: Vec<String> = env::args().collect();
    let mut collector = CompanyDataCollector::default();

    if args.len() >= 3 && args[1] == "--doc" {
        let doc_id = &args[2];
        match collector.get_document(doc_id) {
            Some(payload) => {
                println!(
                    "{}",
                    serde_json::to_string(&payload).expect("serialize document payload")
                );
            }
            None => {
                eprintln!("DOC_NOT_FOUND: {}", doc_id);
                std::process::exit(2);
            }
        }
        return;
    }

    let snap = collector.collect();
    println!(
        "{}",
        serde_json::to_string(&snap).expect("serialize company snapshot")
    );
}
