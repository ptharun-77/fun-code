import type { Role } from '@fun-code/contracts';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';
import type { CourseModule, CreateCourseInput } from './learning.schemas';

export interface CourseRecord {
  id: string;
  tenantId: string | null;
  scope: 'GLOBAL' | 'TENANT';
  title: string;
  slug: string;
  category: string;
  description: string;
  prerequisites: string[];
  modules: CourseModule[];
  totalLessons: number;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface EnrollmentRecord {
  id: string;
  uid: string;
  tenantId: string;
  courseId: string;
  completedLessonIds: string[];
  progressPercent: number;
  status: 'IN_PROGRESS' | 'COMPLETED';
  enrolledAt: string;
  updatedAt: string;
}

@Injectable()
export class LearningService {
  constructor(private readonly firestore: FirestoreService) {}

  async listCourses(tenantId: string): Promise<CourseRecord[]> {
    const col = this.firestore.collection('courses');
    const [globalSnap, tenantSnap] = await Promise.all([
      col.where('scope', '==', 'GLOBAL').limit(100).get(),
      col.where('tenantId', '==', tenantId).limit(100).get(),
    ]);

    const seen = new Set<string>();
    const results: CourseRecord[] = [];
    for (const snap of [...globalSnap.docs, ...tenantSnap.docs]) {
      if (seen.has(snap.id)) continue;
      seen.add(snap.id);
      const data = snap.data();
      results.push({
        ...data,
        id: snap.id,
        createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
        updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
      } as CourseRecord);
    }
    return results;
  }

  async createCourse(
    tenantId: string,
    actorUid: string,
    input: CreateCourseInput,
    actorRole?: Role,
  ): Promise<CourseRecord> {
    const isPlatformAdmin =
      actorRole === undefined
        ? false
        : (actorRole as string) === 'SUPER_ADMIN' ||
          (actorRole as string) === 'PLATFORM_ADMIN';
    if (input.scope === 'GLOBAL' && !isPlatformAdmin) {
      throw new ForbiddenException({
        code: 'GLOBAL_COURSE_REQUIRES_PLATFORM_ROLE',
        message: 'Only SUPER_ADMIN or PLATFORM_ADMIN can create global courses.',
      });
    }

    const docRef = this.firestore.collection('courses').doc();
    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();
    const totalLessons = input.modules.reduce(
      (sum, mod) => sum + mod.lessons.length,
      0,
    );

    const record: CourseRecord = {
      id: docRef.id,
      tenantId: input.scope === 'GLOBAL' ? null : tenantId,
      scope: input.scope,
      title: input.title,
      slug: input.slug,
      category: input.category,
      description: input.description,
      prerequisites: input.prerequisites,
      modules: input.modules,
      totalLessons,
      version: input.version,
      createdBy: actorUid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await docRef.set({
      ...record,
      createdAt: serverTs,
      updatedAt: serverTs,
    });

    return record;
  }

  async enroll(
    tenantId: string,
    uid: string,
    courseId: string,
  ): Promise<EnrollmentRecord> {
    const course = await this.requireCourseForTenant(tenantId, courseId);
    const enrollmentId = `${uid}_${course.id}`;
    const docRef = this.firestore.collection('enrollments').doc(enrollmentId);
    const existingSnap = await docRef.get();

    if (existingSnap.exists) {
      const data = existingSnap.data() ?? {};
      return {
        ...data,
        id: existingSnap.id,
        enrolledAt: this.firestore.normalizeTimestamp(data['enrolledAt']),
        updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
      } as EnrollmentRecord;
    }

    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();
    const record: EnrollmentRecord = {
      id: enrollmentId,
      uid,
      tenantId,
      courseId: course.id,
      completedLessonIds: [],
      progressPercent: 0,
      status: 'IN_PROGRESS',
      enrolledAt: nowIso,
      updatedAt: nowIso,
    };

    await docRef.set({
      ...record,
      enrolledAt: serverTs,
      updatedAt: serverTs,
    });

    return record;
  }

  async completeLesson(
    tenantId: string,
    uid: string,
    courseId: string,
    lessonId: string,
  ): Promise<EnrollmentRecord> {
    const course = await this.requireCourseForTenant(tenantId, courseId);
    const validLessonIds = new Set(
      course.modules.flatMap((m) => m.lessons.map((l) => l.lessonId)),
    );
    if (!validLessonIds.has(lessonId)) {
      throw new NotFoundException({
        code: 'LESSON_NOT_FOUND',
        message: `Lesson "${lessonId}" not found in course "${courseId}"`,
      });
    }

    const enrollmentId = `${uid}_${course.id}`;
    const docRef = this.firestore.collection('enrollments').doc(enrollmentId);
    const snap = await docRef.get();
    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();

    const existingCompleted = snap.exists
      ? ((snap.data()?.['completedLessonIds'] as string[] | undefined) ?? [])
      : [];
    const completedSet = new Set(existingCompleted);
    completedSet.add(lessonId);
    const completedLessonIds = Array.from(completedSet);
    const total = Math.max(1, course.totalLessons);
    const progressPercent = Math.min(
      100,
      Math.round((completedLessonIds.length / total) * 100),
    );
    const status: EnrollmentRecord['status'] =
      progressPercent >= 100 ? 'COMPLETED' : 'IN_PROGRESS';

    const record: EnrollmentRecord = {
      id: enrollmentId,
      uid,
      tenantId,
      courseId: course.id,
      completedLessonIds,
      progressPercent,
      status,
      enrolledAt: snap.exists
        ? this.firestore.normalizeTimestamp(snap.data()?.['enrolledAt'])
        : nowIso,
      updatedAt: nowIso,
    };

    const existingEnrolledAt: unknown = snap.exists
      ? snap.data()?.['enrolledAt']
      : serverTs;
    await docRef.set(
      {
        ...record,
        enrolledAt: existingEnrolledAt,
        updatedAt: serverTs,
      },
      { merge: true },
    );

    return record;
  }

  private async requireCourseForTenant(
    tenantId: string,
    courseId: string,
  ): Promise<CourseRecord> {
    const snap = await this.firestore.collection('courses').doc(courseId).get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'COURSE_NOT_FOUND',
        message: `Course "${courseId}" not found`,
      });
    }
    const data = snap.data() ?? {};
    if (data['scope'] !== 'GLOBAL' && data['tenantId'] !== tenantId) {
      throw new NotFoundException({
        code: 'COURSE_NOT_FOUND',
        message: `Course "${courseId}" not found in tenant`,
      });
    }
    return {
      ...data,
      id: snap.id,
      createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
    } as CourseRecord;
  }
}
