import type {
  GrowthScoreBreakdown,
  GrowthScoreComponentScores,
  GrowthScoreConfig,
  SkillConfidenceLabel,
  UserSkillSnapshot,
} from '@fun-code/contracts';
import { BadRequestException, Injectable } from '@nestjs/common';

export const DEFAULT_GROWTH_SCORE_CONFIG: GrowthScoreConfig = {
  version: '1.0.0',
  weights: {
    problemSolving: 0.25,
    skillMastery: 0.2,
    difficultyProgression: 0.15,
    consistency: 0.15,
    contest: 0.1,
    assessment: 0.1,
    codeQuality: 0.05,
  },
  easyOnlyMasteryCap: 55,
  mediumUnlockedMasteryCap: 80,
  confidenceThresholds: {
    mediumMin: 3,
    highMin: 8,
  },
};

export interface SkillMasteryInput {
  distinctEasySolved: number;
  distinctMediumSolved: number;
  distinctHardSolved: number;
  attemptCount: number;
  solvedCount: number;
  averageCodeQuality?: number;
}

export interface StudentGrowthInputs {
  snapshots: readonly UserSkillSnapshot[];
  streakDays?: number;
  contestScore?: number;
  assessmentScore?: number;
  averageCodeQuality?: number;
  evidenceCountOverride?: number;
}

function clamp(value: number, min = 0, max = 100): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

@Injectable()
export class GrowthScoreService {
  private readonly defaultConfig: GrowthScoreConfig = DEFAULT_GROWTH_SCORE_CONFIG;

  validateConfig(config: GrowthScoreConfig): void {
    const values: number[] = Object.values(config.weights) as number[];
    for (const w of values) {
      if (!Number.isFinite(w) || w < 0) {
        throw new BadRequestException({
          code: 'INVALID_GROWTH_WEIGHTS',
          message: 'All Growth Score weights must be finite non-negative numbers',
        });
      }
    }

    const sum = values.reduce((acc, w) => acc + w, 0);
    if (Math.abs(sum - 1) > 1e-6) {
      throw new BadRequestException({
        code: 'INVALID_GROWTH_WEIGHTS_SUM',
        message: `Growth Score weights must sum to 1.0 (100%), received ${sum}`,
      });
    }
  }

  getConfig(): GrowthScoreConfig {
    this.validateConfig(this.defaultConfig);
    return this.defaultConfig;
  }

  computeConfidenceLabel(
    evidenceCount: number,
    config: GrowthScoreConfig = this.defaultConfig,
  ): SkillConfidenceLabel {
    if (evidenceCount >= config.confidenceThresholds.highMin) {
      return 'HIGH';
    }
    if (evidenceCount >= config.confidenceThresholds.mediumMin) {
      return 'MEDIUM';
    }
    return 'LOW';
  }

  /**
   * Computes bounded, difficulty-gated mastery (0-100) decoupled from raw
   * submission volume:
   * - Distinct problem solves are deduplicated upstream by problemId.
   * - Easy-only solves saturate below `easyOnlyMasteryCap` (55) regardless of volume.
   * - Medium solves unlock up to `mediumUnlockedMasteryCap` (80).
   * - Hard solves unlock the remaining 80-100 mastery tier.
   */
  computeSkillMastery(
    input: SkillMasteryInput,
    config: GrowthScoreConfig = this.defaultConfig,
  ): number {
    const easy = Math.max(0, input.distinctEasySolved);
    const medium = Math.max(0, input.distinctMediumSolved);
    const hard = Math.max(0, input.distinctHardSolved);

    if (easy === 0 && medium === 0 && hard === 0) {
      return 0;
    }

    const easyCap = config.easyOnlyMasteryCap;
    const medCap = config.mediumUnlockedMasteryCap;

    const easyTerm = easyCap * (1 - Math.exp(-easy / 4));
    const mediumTerm = (medCap - easyCap) * (1 - Math.exp(-medium / 3));
    const hardTerm = (100 - medCap) * (1 - Math.exp(-hard / 2));

    let tierCap = 100;
    if (medium === 0 && hard === 0) {
      tierCap = easyCap;
    } else if (hard === 0) {
      tierCap = medCap;
    }

    const passRatio =
      input.attemptCount > 0
        ? clamp(input.solvedCount / input.attemptCount, 0, 1)
        : 1;
    const qualityMultiplier = 0.75 + 0.25 * passRatio;

    const raw = (easyTerm + mediumTerm + hardTerm) * qualityMultiplier;
    return round2(clamp(raw, 0, tierCap));
  }

  calculateGrowthScore(
    components: GrowthScoreComponentScores,
    evidenceCount: number,
    config: GrowthScoreConfig = this.defaultConfig,
  ): GrowthScoreBreakdown {
    this.validateConfig(config);

    const normalized: GrowthScoreComponentScores = {
      problemSolving: round2(clamp(components.problemSolving)),
      skillMastery: round2(clamp(components.skillMastery)),
      difficultyProgression: round2(clamp(components.difficultyProgression)),
      consistency: round2(clamp(components.consistency)),
      contest: round2(clamp(components.contest)),
      assessment: round2(clamp(components.assessment)),
      codeQuality: round2(clamp(components.codeQuality)),
    };

    const w = config.weights;
    const weighted =
      normalized.problemSolving * w.problemSolving +
      normalized.skillMastery * w.skillMastery +
      normalized.difficultyProgression * w.difficultyProgression +
      normalized.consistency * w.consistency +
      normalized.contest * w.contest +
      normalized.assessment * w.assessment +
      normalized.codeQuality * w.codeQuality;

    return {
      version: config.version,
      overallScore: round2(clamp(weighted)),
      confidence: this.computeConfidenceLabel(evidenceCount, config),
      evidenceCount: Math.max(0, Math.floor(evidenceCount)),
      components: normalized,
      weights: { ...w },
    };
  }

  evaluateFromSkillSnapshots(
    inputs: StudentGrowthInputs,
    config: GrowthScoreConfig = this.defaultConfig,
  ): GrowthScoreBreakdown {
    const distinctSolvedSet = new Set<string>();
    const distinctAttemptedSet = new Set<string>();
    let totalEasy = 0;
    let totalMedium = 0;
    let totalHard = 0;
    let masterySum = 0;
    let qualitySum = 0;
    let qualityCount = 0;

    for (const snap of inputs.snapshots) {
      for (const pid of snap.solvedProblemIds) {
        distinctSolvedSet.add(pid);
      }
      for (const pid of snap.attemptedProblemIds) {
        distinctAttemptedSet.add(pid);
      }
      totalEasy += snap.distinctEasySolved;
      totalMedium += snap.distinctMediumSolved;
      totalHard += snap.distinctHardSolved;
      masterySum += snap.masteryScore;
      if (snap.attemptCount > 0) {
        qualitySum += snap.averageCodeQuality;
        qualityCount += 1;
      }
    }

    const skillCount = inputs.snapshots.length;
    const avgSkillMastery = skillCount > 0 ? masterySum / skillCount : 0;

    // Problem solving blends distinct problem volume (saturating) with tier progress
    const distinctSolvedCount =
      distinctSolvedSet.size > 0
        ? distinctSolvedSet.size
        : totalEasy + totalMedium + totalHard;
    const problemSolving = 100 * (1 - Math.exp(-distinctSolvedCount / 12));

    // Difficulty progression rewards moving beyond easy into medium and hard
    const weightedTierPoints = totalMedium * 12 + totalHard * 25 + Math.min(totalEasy * 2, 15);
    const difficultyProgression = clamp(weightedTierPoints);

    const streak = Math.max(0, inputs.streakDays ?? 0);
    const consistency = clamp(100 * (1 - Math.exp(-streak / 7)));
    const contest = clamp(inputs.contestScore ?? 0);
    const assessment = clamp(inputs.assessmentScore ?? 0);
    const codeQuality =
      inputs.averageCodeQuality !== undefined
        ? clamp(inputs.averageCodeQuality)
        : qualityCount > 0
          ? clamp(qualitySum / qualityCount)
          : 0;

    const evidenceCount =
      inputs.evidenceCountOverride ??
      (distinctAttemptedSet.size > 0
        ? distinctAttemptedSet.size
        : inputs.snapshots.reduce((acc, s) => acc + s.evidenceCount, 0));

    return this.calculateGrowthScore(
      {
        problemSolving,
        skillMastery: avgSkillMastery,
        difficultyProgression,
        consistency,
        contest,
        assessment,
        codeQuality,
      },
      evidenceCount,
      config,
    );
  }
}
