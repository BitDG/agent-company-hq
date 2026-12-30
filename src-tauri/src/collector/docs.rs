// [安全白名单文档读取器] 仅允许通过已登记 doc_id 读取文本，杜绝路径穿越与敏感凭证泄露

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use crate::collector::{redact_sensitive, strip_win_prefix, truncate_chars};
use crate::models::DocumentPayload;

const MAX_DOC_CHARS: usize = 80_000;

#[derive(Debug, Default)]
pub struct DocRegistry {
    entries: HashMap<String, (String, PathBuf)>,
}

impl DocRegistry {
    pub fn clear(&mut self) {
        self.entries.clear();
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    // [白名单登记] 仅登记存在且为普通文件的规范化路径
    pub fn register(&mut self, doc_id: &str, title: &str, path: &Path) -> Option<String> {
        if !path.is_file() {
            return None;
        }
        let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        self.entries
            .insert(doc_id.to_string(), (title.to_string(), resolved));
        Some(doc_id.to_string())
    }

    // [安全文档读取] 按白名单 doc_id 读取并执行 80KB 字符截断与敏感正则脱敏
    pub fn read_document(&self, doc_id: &str) -> Option<DocumentPayload> {
        let (title, resolved) = self.entries.get(doc_id)?;
        let metadata = fs::metadata(resolved).ok()?;
        if !metadata.is_file() {
            return None;
        }
        let bytes = fs::read(resolved).ok()?;
        let raw_lossy = String::from_utf8_lossy(&bytes);
        let truncated = if raw_lossy.chars().count() > MAX_DOC_CHARS {
            format!(
                "{}\n\n... (内容超过 80KB 已截断)",
                truncate_chars(&raw_lossy, MAX_DOC_CHARS)
            )
        } else {
            raw_lossy.into_owned()
        };
        let sanitized = redact_sensitive(&truncated);
        let clean_path = strip_win_prefix(&resolved.to_string_lossy()).replace('\\', "/");

        Some(DocumentPayload {
            doc_id: doc_id.to_string(),
            title: title.clone(),
            path_display: clean_path,
            size_bytes: metadata.len(),
            content: sanitized,
        })
    }
}
