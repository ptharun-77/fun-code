import type { Tenant } from '@fun-code/contracts';
import { Injectable } from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';
import { GlobalBaseRepository } from '../../common/firestore/global-base.repository';

@Injectable()
export class TenantsRepository extends GlobalBaseRepository<Tenant> {
  constructor(firestore: FirestoreService) {
    super(firestore, 'tenants');
  }

  async findBySlug(slug: string): Promise<Tenant | null> {
    const snap = await this.collection()
      .where('slug', '==', slug)
      .limit(1)
      .get();
    const docSnap = snap.docs[0];
    if (!docSnap) {
      return null;
    }
    return this.mapSnapshot(docSnap);
  }
}
