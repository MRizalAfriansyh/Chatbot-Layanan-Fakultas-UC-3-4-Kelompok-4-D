import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDatabase } from '../src/database.js';
import { createKnowledgeBase } from '../src/knowledge/knowledgeBase.js';

export const fixturesFolder = fileURLToPath(new URL('./fixtures/', import.meta.url));
export const knowledgeFolder = fileURLToPath(new URL('../knowledge/', import.meta.url));
export const fixture = (name) => readFileSync(fixturesFolder + name);

// Basis data memori + knowledge base berisi SK Rektor asli (dokumen awal), siap dipakai.
export async function createTestKnowledge({ embedder = null, seed = true } = {}) {
  const db = createDatabase();
  const kb = createKnowledgeBase({ db, embedder });
  if (seed) kb.seedFromFolder(knowledgeFolder);
  await kb.whenIdle();
  return { db, kb };
}

export async function addFixture(kb, fileName, { title, access = 'publik' } = {}) {
  const document = kb.addDocument({ fileName, buffer: fixture(fileName), title, access });
  await kb.whenIdle();
  return document.id;
}

export const sourceTitles = (result) => result.sources.map((source) => source.title);
