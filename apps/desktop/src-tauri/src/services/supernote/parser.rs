//! Read-only parser for the Supernote `.note` container.
//!
//! ```text
//! 0        "note"                    file type ("mark" = PDF annotations, refused)
//! 4        "SN_FILE_VER_<8 digits>"  signature
//! …        blocks                    each: u32 LE length + payload
//! EOF-8    "tail"
//! EOF-4    u32 LE address of the footer block
//! ```
//!
//! A metadata block's payload is ASCII `<KEY:VALUE>` pairs. The footer
//! maps `PAGE<n>` to page blocks; a page block maps layer names to layer
//! blocks; a layer block's `LAYERBITMAP` is the address of its pixel data.
//!
//! The file is untrusted. Every address and length is checked against the
//! buffer before use and nothing here indexes or allocates by a value read
//! from the file; a violation is `AppError::Validation`. Page sizes come
//! from the device model, never from a length in the file.

use std::ops::Range;

use crate::domain::AppError;

/// Largest `.note` file that is read into memory.
pub const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;
/// Most pages a file may declare.
pub const MAX_PAGES: usize = 5000;
/// Largest metadata block (real ones are a few hundred bytes).
const MAX_META_BYTES: usize = 1024 * 1024;
/// Most metadata bytes parsed for one file, all blocks together. Blocks
/// may overlap or be named more than once, so without this the parse
/// work would not be bounded by the file size. A real 5000-page file
/// needs well under half of it.
const MAX_META_TOTAL: usize = 16 * 1024 * 1024;

const TYPE_LEN: usize = 4;
const SIGNATURE_PREFIX: &[u8] = b"SN_FILE_VER_";
const HEADER_LEN: usize = 24;
/// First signature of the generation whose bitmaps carry anti-aliasing
/// greys as raw colour codes.
const HIGHRES_SINCE: u32 = 2023_0015;

/// Layer names in the order the reference app draws them (bottom first).
pub(super) const LAYER_NAMES: [&str; 5] = ["BGLAYER", "MAINLAYER", "LAYER1", "LAYER2", "LAYER3"];
pub(super) const BG_LAYER: &str = "BGLAYER";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Protocol {
    Rle,
    Png,
    /// Anything else. The name is not kept: it is attacker-sized.
    Other,
}

#[derive(Debug, Clone)]
pub(super) struct Layer {
    pub name: &'static str,
    pub protocol: Protocol,
    /// Byte range of the pixel data inside the file.
    pub range: Range<usize>,
}

#[derive(Debug, Clone)]
pub(super) struct Page {
    pub width: u32,
    pub height: u32,
    /// Visible layers that have pixel data, bottom first.
    pub layers: Vec<Layer>,
}

/// A parsed `.note` file. Owns the file bytes so pages can be rendered
/// later without touching the disk again.
pub struct Notebook {
    data: Vec<u8>,
    pages: Vec<Page>,
    highres: bool,
}

impl std::fmt::Debug for Notebook {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Notebook")
            .field("bytes", &self.data.len())
            .field("pages", &self.pages.len())
            .finish()
    }
}

fn invalid(msg: impl Into<String>) -> AppError {
    AppError::Validation(msg.into())
}

/// `<KEY:VALUE>` pairs of one metadata block, in file order.
struct Meta(Vec<(String, String)>);

impl Meta {
    fn parse(payload: &[u8]) -> Self {
        let mut out = Vec::new();
        let mut i = 0;
        while i < payload.len() {
            if payload[i] != b'<' {
                i += 1;
                continue;
            }
            let rest = &payload[i + 1..];
            let Some(colon) = rest
                .iter()
                .position(|&b| matches!(b, b':' | b'<' | b'>'))
                .filter(|&p| rest[p] == b':' && p > 0)
            else {
                i += 1;
                continue;
            };
            let value = &rest[colon + 1..];
            let Some(end) = value
                .iter()
                .position(|&b| matches!(b, b':' | b'<' | b'>'))
                .filter(|&p| value[p] == b'>')
            else {
                i += 1;
                continue;
            };
            out.push((
                String::from_utf8_lossy(&rest[..colon]).into_owned(),
                String::from_utf8_lossy(&value[..end]).into_owned(),
            ));
            i += 1 + colon + 1 + end + 1;
        }
        Meta(out)
    }

    fn get(&self, key: &str) -> Option<&str> {
        self.0
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    /// A block address stored under `key`; `None` when absent or `0`.
    fn address(&self, key: &str) -> Result<Option<usize>, AppError> {
        match self.get(key) {
            None => Ok(None),
            Some(v) => parse_address(key, v),
        }
    }
}

fn parse_address(key: &str, value: &str) -> Result<Option<usize>, AppError> {
    let n: usize = value
        .trim()
        .parse()
        .map_err(|_| invalid(format!("corrupt Supernote file: bad address for {key}")))?;
    Ok((n != 0).then_some(n))
}

/// The payload range of the length-prefixed block at `addr`.
fn block_range(data: &[u8], addr: usize, what: &str) -> Result<Range<usize>, AppError> {
    let outside = || {
        invalid(format!(
            "corrupt Supernote file: {what} lies outside the file"
        ))
    };
    let start = addr.checked_add(4).ok_or_else(outside)?;
    let len_bytes: [u8; 4] = data
        .get(addr..start)
        .and_then(|b| b.try_into().ok())
        .ok_or_else(outside)?;
    let len = u32::from_le_bytes(len_bytes) as usize;
    let end = start.checked_add(len).ok_or_else(outside)?;
    if addr < HEADER_LEN || end > data.len() {
        return Err(outside());
    }
    Ok(start..end)
}

/// Parse the metadata block at `addr`, charging its size to `budget`.
fn meta_block(data: &[u8], addr: usize, what: &str, budget: &mut usize) -> Result<Meta, AppError> {
    let range = block_range(data, addr, what)?;
    if range.len() > MAX_META_BYTES {
        return Err(invalid(format!(
            "corrupt Supernote file: {what} is too large"
        )));
    }
    *budget = budget
        .checked_sub(range.len())
        .ok_or_else(|| invalid("corrupt Supernote file: it holds too much metadata"))?;
    Ok(Meta::parse(&data[range]))
}

impl Notebook {
    /// Read and parse the file at `path` (at most [`MAX_FILE_BYTES`]).
    pub fn open(path: &std::path::Path) -> Result<Self, AppError> {
        use std::io::Read;
        // Checked before opening: opening a named pipe would block.
        let meta = std::fs::metadata(path)?;
        if !meta.is_file() {
            return Err(invalid("this is not a Supernote note file"));
        }
        let file = std::fs::File::open(path)?;
        let too_large = || {
            invalid(format!(
                "the file is larger than {} MiB",
                MAX_FILE_BYTES / (1024 * 1024)
            ))
        };
        if meta.len() > MAX_FILE_BYTES {
            return Err(too_large());
        }
        // `take` bounds the read even if the file grows after the check.
        let mut data = Vec::new();
        file.take(MAX_FILE_BYTES + 1).read_to_end(&mut data)?;
        if data.len() as u64 > MAX_FILE_BYTES {
            return Err(too_large());
        }
        Self::parse(data)
    }

    pub fn parse(data: Vec<u8>) -> Result<Self, AppError> {
        let version = check_signature(&data)?;
        let highres = version >= HIGHRES_SINCE;

        let n = data.len();
        if n < HEADER_LEN + 8 || &data[n - 8..n - 4] != b"tail" {
            return Err(invalid(
                "corrupt Supernote file: the end of the file is missing",
            ));
        }
        let mut tail = [0u8; 4];
        tail.copy_from_slice(&data[n - 4..]);
        let mut budget = MAX_META_TOTAL;
        let footer = meta_block(
            &data,
            u32::from_le_bytes(tail) as usize,
            "the footer",
            &mut budget,
        )?;

        let device = match footer.address("FILE_FEATURE")? {
            Some(addr) => meta_block(&data, addr, "the header", &mut budget)?
                .get("APPLY_EQUIPMENT")
                .map(str::to_string),
            None => None,
        };
        let (width, height) = match device.as_deref() {
            Some("N5") => (1920, 2560),
            _ => (1404, 1872),
        };

        // `PAGE<n>` keys, in page order.
        let mut page_addrs: Vec<(u32, usize)> = Vec::new();
        for (key, value) in &footer.0 {
            let Some(num) = key.strip_prefix("PAGE") else {
                continue;
            };
            if num.is_empty() || !num.bytes().all(|b| b.is_ascii_digit()) {
                continue;
            }
            let Ok(num) = num.parse::<u32>() else {
                continue;
            };
            let Some(addr) = parse_address(key, value)? else {
                continue;
            };
            if page_addrs.len() >= MAX_PAGES {
                return Err(invalid(format!("the file has more than {MAX_PAGES} pages")));
            }
            page_addrs.push((num, addr));
        }
        if page_addrs.is_empty() {
            return Err(invalid("the Supernote file has no pages"));
        }
        page_addrs.sort_by_key(|&(num, _)| num);
        // Every page has its own number and its own block. Without this a
        // small file could name one block thousands of times.
        let mut seen = std::collections::HashSet::new();
        let distinct = page_addrs.windows(2).all(|w| w[0].0 != w[1].0)
            && page_addrs.iter().all(|&(_, addr)| seen.insert(addr));
        if !distinct {
            return Err(invalid(
                "corrupt Supernote file: two pages share a number or a block",
            ));
        }

        let mut pages = Vec::with_capacity(page_addrs.len());
        for (num, addr) in page_addrs {
            let meta = meta_block(&data, addr, &format!("page {num}"), &mut budget)?;
            pages.push(parse_page(&data, &meta, num, width, height, &mut budget)?);
        }
        Ok(Notebook {
            data,
            pages,
            highres,
        })
    }

    pub fn page_count(&self) -> usize {
        self.pages.len()
    }

    /// `(width, height)` of page `index` (0-based) in pixels.
    pub fn page_size(&self, index: usize) -> Option<(u32, u32)> {
        self.pages.get(index).map(|p| (p.width, p.height))
    }

    pub(super) fn page(&self, index: usize) -> Option<&Page> {
        self.pages.get(index)
    }

    pub(super) fn layer_bytes(&self, layer: &Layer) -> &[u8] {
        // Ranges were validated against `data` in `parse`.
        self.data.get(layer.range.clone()).unwrap_or(&[])
    }

    /// Size of the source file in bytes.
    pub fn source_len(&self) -> u64 {
        self.data.len() as u64
    }

    pub(super) fn highres(&self) -> bool {
        self.highres
    }
}

/// Check the 24-byte header and return the signature's version number.
fn check_signature(data: &[u8]) -> Result<u32, AppError> {
    let not_note = || invalid("this is not a Supernote note file");
    let head = data.get(..HEADER_LEN).ok_or_else(not_note)?;
    let (kind, signature) = head.split_at(TYPE_LEN);
    if kind == b"mark" && signature.starts_with(SIGNATURE_PREFIX) {
        return Err(invalid(
            "this is a Supernote annotation (.mark) file; only .note files are supported",
        ));
    }
    let digits = signature
        .strip_prefix(SIGNATURE_PREFIX)
        .filter(|d| kind == b"note" && d.iter().all(u8::is_ascii_digit))
        .ok_or_else(not_note)?;
    std::str::from_utf8(digits)
        .ok()
        .and_then(|d| d.parse().ok())
        .ok_or_else(not_note)
}

fn parse_page(
    data: &[u8],
    meta: &Meta,
    num: u32,
    width: u32,
    height: u32,
    budget: &mut usize,
) -> Result<Page, AppError> {
    let (width, height) = if meta.get("ORIENTATION") == Some("1090") {
        (height, width)
    } else {
        (width, height)
    };
    let hidden = hidden_layers(meta.get("LAYERINFO"));

    let mut layers = Vec::new();
    for name in layer_order(meta.get("LAYERSEQ")) {
        if hidden.contains(&name) {
            continue;
        }
        let Some(addr) = meta.address(name)? else {
            continue;
        };
        let what = format!("page {num} layer {name}");
        let layer_meta = meta_block(data, addr, &what, budget)?;
        let Some(bitmap) = layer_meta.address("LAYERBITMAP")? else {
            continue;
        };
        let range = block_range(data, bitmap, &what)?;
        let protocol = match layer_meta.get("LAYERPROTOCOL") {
            Some("RATTA_RLE") | None => Protocol::Rle,
            Some("PNG") => Protocol::Png,
            Some(_) => Protocol::Other,
        };
        layers.push(Layer {
            name,
            protocol,
            range,
        });
    }
    Ok(Page {
        width,
        height,
        layers,
    })
}

/// Known layer names, bottom first. `LAYERSEQ` lists them top first;
/// names it leaves out go underneath in the default order.
fn layer_order(seq: Option<&str>) -> Vec<&'static str> {
    let mut listed: Vec<&'static str> = Vec::new();
    for name in seq.unwrap_or("").split(',').rev() {
        if let Some(known) = LAYER_NAMES.iter().find(|n| **n == name.trim()) {
            if !listed.contains(known) {
                listed.push(known);
            }
        }
    }
    let mut order: Vec<&'static str> = LAYER_NAMES
        .iter()
        .copied()
        .filter(|n| !listed.contains(n))
        .collect();
    order.extend(listed);
    order
}

/// Layers that `LAYERINFO` (JSON with `#` in place of `:`) marks as not
/// visible. Anything unparsable hides nothing.
fn hidden_layers(info: Option<&str>) -> Vec<&'static str> {
    let Some(info) = info else {
        return Vec::new();
    };
    let Ok(serde_json::Value::Array(items)) =
        serde_json::from_str::<serde_json::Value>(&info.replace('#', ":"))
    else {
        return Vec::new();
    };
    items
        .iter()
        .filter(|item| item.get("isVisible").and_then(|v| v.as_bool()) == Some(false))
        .filter_map(|item| match item.get("layerId").and_then(|v| v.as_i64()) {
            Some(-1) => Some("BGLAYER"),
            Some(0) => Some("MAINLAYER"),
            Some(1) => Some("LAYER1"),
            Some(2) => Some("LAYER2"),
            Some(3) => Some("LAYER3"),
            _ => None,
        })
        .collect()
}
