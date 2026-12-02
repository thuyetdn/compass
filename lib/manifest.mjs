import { readFileSync } from 'node:fs';
import path from 'node:path';
import { sha256 } from './hash.mjs';

// Derived docs go wrong quietly: the code moves on and the file keeps saying
// what used to be true. The manifest records what each source looked like when
// the docs were written, so the gate can tell the difference between docs that
// still describe the code and docs that only look like they do.

export function buildManifest(root, files) {
  const sources = {};
  for (const relPath of [...files].sort()) {
    try {
      sources[relPath] = sha256(readFileSync(path.join(root, relPath), 'utf8'));
    } catch {
      sources[relPath] = 'sha256:unreadable';
    }
  }
  return { generatedAt: new Date().toISOString(), sources };
}

export function compareManifest(root, manifest, currentFiles) {
  if (!manifest) {
    return { stale: true, reason: 'chưa sinh derived lần nào', changed: [], missing: [], added: [] };
  }
  if (typeof manifest.sources !== 'object' || manifest.sources === null) {
    return { stale: true, reason: 'manifest hỏng — không đọc được danh sách file', changed: [], missing: [], added: [] };
  }

  const recorded = new Set(Object.keys(manifest.sources));
  const present = new Set(currentFiles);

  const changed = [];
  const missing = [];

  for (const relPath of [...recorded].sort()) {
    if (!present.has(relPath)) {
      missing.push(relPath);
      continue;
    }
    let hash;
    try {
      hash = sha256(readFileSync(path.join(root, relPath), 'utf8'));
    } catch {
      // A file that cannot be read now is not the file the docs were built from.
      changed.push(relPath);
      continue;
    }
    if (hash !== manifest.sources[relPath]) changed.push(relPath);
  }

  const added = [...present].filter((f) => !recorded.has(f)).sort();

  return {
    stale: changed.length > 0 || missing.length > 0 || added.length > 0,
    reason: null,
    changed,
    missing,
    added,
  };
}

// ---------------------------------------------------------------- CP-121: manifest theo blob id
//
// Manifest mới mang `id` của từng file như mã băm nguồn tính (`git:<blob>` trong git, `sha256:` của
// nội dung ngoài git), cộng mã băm của `components.json` đã ghi và phiên bản Compass đã quét. Gate
// so `id` hiện tại với manifest, nên không đọc lại file nào git đã biết là không đổi, và không quét
// lại component để biết tài liệu có bị sửa tay: so mã băm của `components.json` là đủ.

export const contentId = (root, rel) => {
  try {
    return sha256(readFileSync(path.join(root, rel), 'utf8'));
  } catch {
    return 'sha256:unreadable';
  }
};

// `entries`: `{ rel, id }`, `id` null thì băm nội dung như manifest cũ.
export function idsOf(root, entries) {
  const ids = new Map();
  for (const { rel, id } of entries) ids.set(rel, id ?? contentId(root, rel));
  return ids;
}

export function buildIdManifest(ids, { componentsHash, compassVersion }) {
  const sources = {};
  for (const rel of [...ids.keys()].sort()) sources[rel] = ids.get(rel);
  return { generatedAt: new Date().toISOString(), compassVersion, componentsHash, sources };
}

export function compareIds(manifest, ids) {
  const recorded = Object.keys(manifest.sources);
  const changed = [];
  const missing = [];
  for (const rel of [...recorded].sort()) {
    if (!ids.has(rel)) missing.push(rel);
    else if (ids.get(rel) !== manifest.sources[rel]) changed.push(rel);
  }
  const known = new Set(recorded);
  const added = [...ids.keys()].filter((rel) => !known.has(rel)).sort();
  return { changed, missing, added };
}
