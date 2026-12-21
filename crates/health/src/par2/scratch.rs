use std::{collections::BTreeMap, fs::File, os::unix::fs::FileExt as _, sync::Arc};

use bytes::Bytes;
use infinidysk_nntp::Body;

use super::{Error, MAX_RECOVERY, MAX_RELEASE};

/// Private temporary storage for a single attempt. The caller supplies an
/// anonymous local file. All contents are discarded on completion or cancellation.
pub(super) struct Scratch {
    file: Arc<File>,
    limit: u64,
    end: u64,
    articles: BTreeMap<String, Option<Stored>>,
}
struct Stored {
    position: u64,
    size: usize,
    offset: u64,
    file_size: u64,
}
impl Scratch {
    pub(super) fn new(file: File, available_bytes: u64) -> Self {
        Self {
            file: Arc::new(file),
            limit: available_bytes.min(MAX_RELEASE + MAX_RECOVERY as u64),
            end: 0,
            articles: BTreeMap::new(),
        }
    }

    /// Charge for the owned key, value and spare B-tree node capacity.
    pub(super) fn index_cost(id: &str) -> usize {
        id.len() + 2 * std::mem::size_of::<(String, Option<Stored>)>() + 64
    }

    pub(super) async fn record(&mut self, id: &str, body: Option<&Body>) -> Result<(), Error> {
        let entry = if let Some(body) = body {
            let size = body.data.len();
            let position = self.end;
            let end = position
                .checked_add(size as u64)
                .filter(|end| *end <= self.limit)
                .ok_or(Error::ScratchCapacity)?;
            let file = Arc::clone(&self.file);
            let data = body.data.clone();
            tokio::task::spawn_blocking(move || file.write_all_at(&data, position))
                .await
                .map_err(|_| Error::Worker)??;
            self.end = end;
            Some(Stored {
                position,
                size,
                offset: body.offset,
                file_size: body.file_size,
            })
        } else {
            None
        };
        self.articles.insert(id.to_owned(), entry);
        Ok(())
    }

    /// Return a snapshot only for the exact message ID and the bound geometry.
    /// A confirmed miss is reusable only within the current attempt.
    pub(super) async fn get(
        &self,
        id: &str,
        offset: u64,
        size: u32,
        file_size: u64,
    ) -> Result<Option<Option<Bytes>>, Error> {
        match self.articles.get(id) {
            Some(None) => Ok(Some(None)),
            Some(Some(entry))
                if entry.offset == offset
                    && entry.file_size == file_size
                    && entry.size == size as usize =>
            {
                let file = Arc::clone(&self.file);
                let position = entry.position;
                let size = entry.size;
                let bytes = tokio::task::spawn_blocking(move || {
                    let mut bytes = vec![0; size];
                    file.read_exact_at(&mut bytes, position)?;
                    Ok::<_, std::io::Error>(Bytes::from(bytes))
                })
                .await
                .map_err(|_| Error::Worker)??;
                Ok(Some(Some(bytes)))
            }
            _ => Ok(None),
        }
    }
}
