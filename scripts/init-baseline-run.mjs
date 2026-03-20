#!/usr/bin/env node

import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = 'true';
      continue;
    }
    args[key] = next;
    i += 1;
  }
  return args;
}

function usage() {
  console.log(`Usage:
  pnpm baseline:init --run-id <id> --commit <sha> --provider <provider> --model <model> [options]

Options:
  --baseline-ref <sha>        Upstream reference commit
  --mode <lesson|paper|explore>
  --budget <low|medium|high>
  --samples-file <path>
  --artifacts-dir <path>

Environment:
  BASE_URL                    Required later for baseline:preflight and run-samples.mjs
`);
}

function requireArg(args, key) {
  const value = args[key];
  if (!value || value === 'true') {
    throw new Error(`Missing required argument --${key}`);
  }
  return value;
}

function hashText(text) {
  return createHash('sha256').update(text).digest('hex');
}

function replacePlaceholders(template, replacements) {
  return Object.entries(replacements).reduce(
    (acc, [key, value]) => acc.replaceAll(`{{${key}}}`, value),
    template,
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help === 'true') {
    usage();
    return;
  }

  const runId = requireArg(args, 'run-id');
  const commitSha = requireArg(args, 'commit');
  const provider = requireArg(args, 'provider');
  const model = requireArg(args, 'model');
  const baselineRef = args['baseline-ref'] || 'fc8b737cbbb42623bda0324d32a667103570e85a';
  const mode = args.mode || 'lesson';
  const budget = args.budget || 'low';

  const allowedModes = new Set(['lesson', 'paper', 'explore']);
  const allowedBudgets = new Set(['low', 'medium', 'high']);
  if (!allowedModes.has(mode)) {
    throw new Error(`Unsupported mode '${mode}'`);
  }
  if (!allowedBudgets.has(budget)) {
    throw new Error(`Unsupported budget '${budget}'`);
  }

  const samplesPath = path.resolve(ROOT_DIR, args['samples-file'] || 'docs/baseline/samples.yml');
  const scoresTemplatePath = path.resolve(
    ROOT_DIR,
    args['scores-template'] || 'docs/baseline/scores.csv',
  );
  const issuesTemplatePath = path.resolve(
    ROOT_DIR,
    args['issues-template'] || 'docs/baseline/issues-template.md',
  );
  const artifactsRoot = path.resolve(ROOT_DIR, args['artifacts-dir'] || 'artifacts/baseline/runs');
  const runDir = path.join(artifactsRoot, runId);

  const samplesText = await fs.readFile(samplesPath, 'utf8');
  const samplesDoc = yaml.load(samplesText);
  const samples = Array.isArray(samplesDoc?.samples) ? samplesDoc.samples : null;
  if (!samples || samples.length === 0) {
    throw new Error(`No samples found in ${path.relative(ROOT_DIR, samplesPath)}`);
  }

  const sampleIds = samples.map((sample) => sample?.id).filter(Boolean);
  if (sampleIds.length !== samples.length) {
    throw new Error('Each sample entry must define an id');
  }
  if (new Set(sampleIds).size !== sampleIds.length) {
    throw new Error('Duplicate sample ids found in samples.yml');
  }

  await fs.mkdir(artifactsRoot, { recursive: true });
  await fs.mkdir(runDir, { recursive: false });

  const scoresTemplate = await fs.readFile(scoresTemplatePath, 'utf8');
  const issuesTemplate = await fs.readFile(issuesTemplatePath, 'utf8');

  await fs.writeFile(path.join(runDir, 'samples.lock.yml'), samplesText);
  await fs.writeFile(path.join(runDir, 'scores.csv'), scoresTemplate);
  await fs.writeFile(
    path.join(runDir, 'issues.md'),
    replacePlaceholders(issuesTemplate, {
      RUN_ID: runId,
      COMMIT_SHA: commitSha,
      PROVIDER: provider,
      MODEL: model,
    }),
  );

  const perSampleArtifacts = [];
  for (const sampleId of sampleIds) {
    const sampleDir = path.join(runDir, sampleId);
    const screenshotsDir = path.join(sampleDir, 'screenshots');
    const exportsDir = path.join(sampleDir, 'exports');

    await fs.mkdir(screenshotsDir, { recursive: true });
    await fs.mkdir(exportsDir, { recursive: true });
    await fs.writeFile(
      path.join(sampleDir, 'notes.md'),
      `# ${sampleId}\n\n- Status:\n- Screenshot paths:\n- Export paths:\n- Notes:\n`,
    );

    perSampleArtifacts.push({
      sampleId,
      screenshots: path.relative(ROOT_DIR, screenshotsDir),
      exports: path.relative(ROOT_DIR, exportsDir),
      notes: path.relative(ROOT_DIR, path.join(sampleDir, 'notes.md')),
    });
  }

  const metadata = {
    runId,
    createdAt: new Date().toISOString(),
    baseline: {
      commitSha,
      upstreamRef: baselineRef,
    },
    runtime: {
      provider,
      model,
      mode,
      toolPolicy: {
        allowWebSearch: false,
        allowImageGeneration: false,
        allowVideoGeneration: false,
        allowTTS: true,
        budgetLevel: budget,
        allowAcademicSearch: false,
        allowRepoRead: false,
        allowDerivationCheck: false,
        allowSandbox: false,
      },
      pdfProvider: 'unpdf',
    },
    templates: {
      samples: path.relative(ROOT_DIR, samplesPath),
      scores: path.relative(ROOT_DIR, scoresTemplatePath),
      issues: path.relative(ROOT_DIR, issuesTemplatePath),
      samplesSha256: hashText(samplesText),
    },
    sampleCount: sampleIds.length,
    sampleArtifacts: perSampleArtifacts,
  };

  await fs.writeFile(
    path.join(runDir, 'run-metadata.json'),
    `${JSON.stringify(metadata, null, 2)}\n`,
  );

  console.log(`Initialized baseline run at ${path.relative(ROOT_DIR, runDir)}`);
  console.log(`Samples: ${sampleIds.length}`);
  console.log(`Provider/model: ${provider} / ${model}`);
  console.log('Next steps:');
  console.log('  1. export BASE_URL=http://127.0.0.1:3000');
  console.log('  2. RUN_DIR=<that path> pnpm baseline:preflight');
  console.log('  3. RUN_DIR=<that path> node data/baseline/automation/run-samples.mjs');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
