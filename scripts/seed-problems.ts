import * as fs from 'node:fs';
import * as path from 'node:path';
import * as admin from 'firebase-admin';
import { STARTER_PROBLEMS } from '../apps/api/src/modules/content/starter-problems.data';

function loadEnvIfExists(filePath: string): void {
  if (!fs.existsSync(filePath)) {
    return;
  }
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    const val = line.slice(eqIndex + 1).trim();
    if (!process.env[key] && val) {
      process.env[key] = val;
    }
  }
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');

  loadEnvIfExists(path.resolve(__dirname, '../apps/api/.env'));

  const projectId =
    process.env['FIREBASE_PROJECT_ID']?.trim() || 'fun-code-local';
  const tenantId = process.env['SEED_TENANT_ID']?.trim() || 'platform';
  const authorId = process.env['SEED_AUTHOR_ID']?.trim() || 'seed-admin';

  if (dryRun) {
    console.log(
      `[seed-problems] DRY RUN: validated ${STARTER_PROBLEMS.length} starter problems for project "${projectId}"`,
    );
    for (const p of STARTER_PROBLEMS) {
      const hiddenCount = p.hiddenTestCases.filter((tc) => tc.isHidden).length;
      console.log(
        `  - #${p.problemNumber} ${p.title} (${p.slug}) [${p.difficulty}] | languages=${p.supportedLanguages.join(',')} | samples=${p.sampleTestCases.length} | hidden=${hiddenCount}`,
      );
    }
    return;
  }

  if (admin.apps.length === 0) {
    admin.initializeApp({ projectId });
  }

  const db = admin.firestore();
  const nowIso = new Date().toISOString();
  const serverTs = admin.firestore.FieldValue.serverTimestamp();

  console.log(
    `[seed-problems] Seeding ${STARTER_PROBLEMS.length} problems into Firestore project "${projectId}"...`,
  );

  for (const item of STARTER_PROBLEMS) {
    const versionId = 'v1';
    const suiteId = 'v1';
    const problemRef = db.collection('problems').doc(item.id);
    const versionRef = problemRef.collection('versions').doc(versionId);
    const suiteRef = problemRef.collection('testSuites').doc(suiteId);

    const totalWeight = item.hiddenTestCases.reduce(
      (sum, tc) => sum + tc.weight,
      0,
    );

    const batch = db.batch();

    batch.set(
      problemRef,
      {
        id: item.id,
        tenantId,
        problemNumber: item.problemNumber,
        slug: item.slug,
        title: item.title,
        difficulty: item.difficulty,
        visibility: item.visibility,
        status: item.status,
        tags: item.tags,
        skills: item.skills,
        supportedLanguages: item.supportedLanguages,
        submissionsCount: item.submissionsCount,
        currentVersionId: versionId,
        authorId,
        isPublic: true,
        publishedAt: nowIso,
        reviewedBy: authorId,
        reviewedAt: nowIso,
        reviewDecision: 'APPROVE',
        reviewComment: 'Seeded starter problem',
        createdAt: serverTs,
        updatedAt: serverTs,
      },
      { merge: true },
    );

    batch.set(
      versionRef,
      {
        id: versionId,
        tenantId,
        problemId: item.id,
        versionNumber: 1,
        status: item.status,
        statementMarkdown: item.statementMarkdown,
        inputFormat: item.inputFormat,
        outputFormat: item.outputFormat,
        constraintsMarkdown: item.constraintsMarkdown,
        sampleTestCases: item.sampleTestCases,
        supportedLanguages: item.supportedLanguages,
        starterCodeByLanguage: item.starterCodeByLanguage,
        timeLimitMs: item.timeLimitMs,
        memoryLimitMb: item.memoryLimitMb,
        checkerConfig: item.checkerConfig,
        createdBy: authorId,
        publishedAt: nowIso,
        reviewedBy: authorId,
        reviewedAt: nowIso,
        createdAt: serverTs,
        updatedAt: serverTs,
      },
      { merge: true },
    );

    batch.set(
      suiteRef,
      {
        id: suiteId,
        serverOnly: true,
        tenantId,
        problemId: item.id,
        problemVersionId: versionId,
        testCases: item.hiddenTestCases,
        privateEditorialMarkdown: item.privateEditorialMarkdown,
        totalWeight,
        createdBy: authorId,
        createdAt: serverTs,
        updatedAt: serverTs,
      },
      { merge: true },
    );

    await batch.commit();
    console.log(
      `  ✓ Seeded #${item.problemNumber} ${item.title} (${item.slug}) -> problems/${item.id}/{versions/v1, testSuites/v1}`,
    );
  }

  console.log('[seed-problems] Complete.');
}

main().catch((err: unknown) => {
  console.error('[seed-problems] Failed:', err);
  process.exitCode = 1;
});
