export interface StandardEventEnvelope<
  TPayload extends Record<string, unknown> = Record<string, unknown>,
> {
  eventId: string;
  eventType: string;
  tenantId: string;
  actorId: string;
  resourceId: string;
  occurredAt: string;
  schemaVersion: number;
  correlationId: string;
  idempotencyKey: string;
  payload: TPayload;
}
