import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { ResearchKnowledgeBase } from '../types/generation.ts';
import { writeJsonFileAtomic } from '../server/classroom-storage.ts';

const RESEARCH_KNOWLEDGE_DIR = path.join(process.cwd(), 'data', 'research-knowledge');

export interface PersistedResearchKnowledgeBase extends ResearchKnowledgeBase {
  createdAt: number;
  signatureHash: string;
}

function buildSignatureHash(signature: string): string {
  return createHash('sha256').update(signature).digest('hex');
}

function knowledgeBaseFilePath(signature: string): string {
  return path.join(RESEARCH_KNOWLEDGE_DIR, `${buildSignatureHash(signature)}.json`);
}

export async function readKnowledgeBaseBySignature(
  signature: string,
): Promise<PersistedResearchKnowledgeBase | null> {
  if (!signature) return null;

  try {
    const content = await fs.readFile(knowledgeBaseFilePath(signature), 'utf-8');
    return JSON.parse(content) as PersistedResearchKnowledgeBase;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

export async function writeKnowledgeBaseBySignature(
  signature: string,
  knowledgeBase: ResearchKnowledgeBase,
): Promise<PersistedResearchKnowledgeBase> {
  const now = Date.now();
  const existing = await readKnowledgeBaseBySignature(signature);
  const persisted: PersistedResearchKnowledgeBase = {
    ...knowledgeBase,
    createdAt: existing?.createdAt || now,
    updatedAt: knowledgeBase.updatedAt || now,
    signatureHash: buildSignatureHash(signature),
  };

  await writeJsonFileAtomic(knowledgeBaseFilePath(signature), persisted);
  return persisted;
}
