import type { CursorPaginationResult, Submission } from '@fun-code/contracts';
import { Injectable } from '@nestjs/common';
import {
  BaseRepository,
  type RepositoryListOptions,
} from '../../common/firestore/base.repository';
import { FirestoreService } from '../../common/firestore/firestore.service';

@Injectable()
export class SubmissionsRepository extends BaseRepository<Submission> {
  constructor(firestore: FirestoreService) {
    super(firestore, 'submissions');
  }

  async listForUser(
    tenantId: string,
    userId: string,
    options: RepositoryListOptions = {},
  ): Promise<CursorPaginationResult<Submission>> {
    return this.list(tenantId, {
      ...options,
      filters: [
        { field: 'userId', op: '==', value: userId },
        ...(options.filters ?? []),
      ],
    });
  }
}
