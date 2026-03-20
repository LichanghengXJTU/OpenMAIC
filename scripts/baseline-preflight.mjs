#!/usr/bin/env node

process.env.PREFLIGHT_ONLY = 'true';

await import('../data/baseline/automation/run-samples.mjs');
