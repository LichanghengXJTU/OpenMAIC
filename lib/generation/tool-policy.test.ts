import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createToolPolicyPreset,
  isAcademicSearchEnabled,
  resolveToolPolicy,
} from './tool-policy.ts';

test('createToolPolicyPreset defaults paper mode to guard evidence discipline', () => {
  assert.equal(createToolPolicyPreset('paper').evidenceDiscipline, 'guard');
  assert.equal(createToolPolicyPreset('lesson').evidenceDiscipline, 'display');
  assert.equal(createToolPolicyPreset('explore').evidenceDiscipline, 'display');
});

test('resolveToolPolicy keeps paper research capabilities but blocks repo read outside explore', () => {
  const policy = resolveToolPolicy('paper', {
    allowWebSearch: true,
    allowAcademicSearch: true,
    allowDerivationCheck: true,
    allowRepoRead: true,
    evidenceDiscipline: 'guard',
  });

  assert.equal(policy.allowAcademicSearch, true);
  assert.equal(policy.allowDerivationCheck, true);
  assert.equal(policy.allowRepoRead, false);
  assert.equal(policy.evidenceDiscipline, 'guard');
});

test('resolveToolPolicy keeps repo read only in explore mode and locks lesson mode research off', () => {
  const explorePolicy = resolveToolPolicy('explore', {
    allowWebSearch: true,
    allowAcademicSearch: true,
    allowDerivationCheck: true,
    allowRepoRead: true,
    evidenceDiscipline: 'guard',
  });
  assert.equal(explorePolicy.allowRepoRead, true);
  assert.equal(explorePolicy.evidenceDiscipline, 'display');

  const lessonPolicy = resolveToolPolicy('lesson', {
    allowAcademicSearch: true,
    allowDerivationCheck: true,
    allowRepoRead: true,
    evidenceDiscipline: 'guard',
  });
  assert.equal(lessonPolicy.allowAcademicSearch, false);
  assert.equal(lessonPolicy.allowDerivationCheck, false);
  assert.equal(lessonPolicy.allowRepoRead, false);
  assert.equal(lessonPolicy.evidenceDiscipline, 'display');
});

test('isAcademicSearchEnabled requires both web search and academic search flags', () => {
  assert.equal(
    isAcademicSearchEnabled({
      toolPolicy: {
        allowWebSearch: true,
        allowAcademicSearch: true,
      } as never,
    }),
    true,
  );

  assert.equal(
    isAcademicSearchEnabled({
      toolPolicy: {
        allowWebSearch: false,
        allowAcademicSearch: true,
      } as never,
    }),
    false,
  );
});
