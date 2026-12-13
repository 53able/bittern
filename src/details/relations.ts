const inverseRelations = Object.freeze({
  subtask: 'parenttask',
  parenttask: 'subtask',
  related: 'related',
  duplicateof: 'duplicates',
  duplicates: 'duplicateof',
  blocking: 'blocked',
  blocked: 'blocking',
  precedes: 'follows',
  follows: 'precedes',
  copiedfrom: 'copiedto',
  copiedto: 'copiedfrom',
} as const)

export type RelationKind = keyof typeof inverseRelations

export function isRelationKind(value: unknown): value is RelationKind {
  return typeof value === 'string' && Object.hasOwn(inverseRelations, value)
}

export function inverseRelation(kind: RelationKind): RelationKind {
  return inverseRelations[kind]
}
