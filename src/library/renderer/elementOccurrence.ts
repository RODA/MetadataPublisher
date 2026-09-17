/** Resolves element cardinality from a parent's schema content model. */

type SchemaParticle = {
  kind?: string;
  name?: string;
  max?: number | string | null;
  particles?: SchemaParticle[];
};

type ElementMetadata = {
  contentModel?: SchemaParticle;
  repeatable?: unknown;
  isRepeatable?: unknown;
  multiple?: unknown;
  cardinality?: unknown;
  occurs?: unknown;
  maxOccurs?: unknown;
};

export type ElementMetadataIndex = Record<string, ElementMetadata | undefined>;

const normalizeElementName = (name: string): string => {
  const withoutNamespace = name.includes(':') ? (name.split(':').pop() || name) : name;
  return withoutNamespace.replace(/\.\d+$/u, '');
};

const getElementMetadata = (
  elements: ElementMetadataIndex | null | undefined,
  name: string,
): ElementMetadata | undefined => {
  if (!elements || !name) return undefined;

  const normalized = normalizeElementName(name);
  const direct = elements[normalized] ?? elements[name];
  if (direct) return direct;

  const normalizedLower = normalized.toLowerCase();
  const matchingKey = Object.keys(elements).find((key) => (
    normalizeElementName(key).toLowerCase() === normalizedLower
  ));

  return matchingKey ? elements[matchingKey] : undefined;
};

const particleMaximum = (value: number | string | null | undefined): number => {
  if (value === null) return Number.POSITIVE_INFINITY;
  if (value === undefined) return 1;
  if (typeof value === 'number') return value;

  const normalized = value.toLowerCase();
  if (normalized === 'unbounded') return Number.POSITIVE_INFINITY;

  const parsed = Number.parseInt(normalized, 10);
  return Number.isNaN(parsed) ? 1 : parsed;
};

const multiplyMaximum = (left: number, right: number): number => {
  if (left === 0 || right === 0) return 0;
  if (!Number.isFinite(left) || !Number.isFinite(right)) return Number.POSITIVE_INFINITY;
  return left * right;
};

const childMaximumInParticle = (particle: SchemaParticle, childName: string): number => {
  const ownMaximum = particleMaximum(particle.max);

  if (particle.kind === 'element') {
    const particleName = normalizeElementName(String(particle.name ?? '')).toLowerCase();
    return particleName === childName ? ownMaximum : 0;
  }

  const children = Array.isArray(particle.particles) ? particle.particles : [];
  const childMaximums = children.map((child) => childMaximumInParticle(child, childName));
  const nestedMaximum = particle.kind === 'choice'
    ? Math.max(0, ...childMaximums)
    : childMaximums.reduce((total, maximum) => total + maximum, 0);

  return multiplyMaximum(ownMaximum, nestedMaximum);
};

const legacyRepeatable = (metadata: ElementMetadata | undefined): boolean => {
  if (!metadata) return false;

  const value = metadata.repeatable
    ?? metadata.isRepeatable
    ?? metadata.multiple
    ?? metadata.cardinality
    ?? metadata.occurs
    ?? metadata.maxOccurs;

  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 1 && value !== 0;
  if (typeof value !== 'string') return false;

  const normalized = value.toLowerCase();
  if (
    normalized === 'true'
    || normalized === 'multiple'
    || normalized === 'many'
    || normalized === 'unbounded'
  ) {
    return true;
  }

  const parsed = Number.parseInt(normalized, 10);
  return !Number.isNaN(parsed) && parsed !== 1 && parsed !== 0;
};

export const getChildMaximumOccurrences = (
  elements: ElementMetadataIndex | null | undefined,
  parentName: string | null | undefined,
  childName: string,
): number | null | undefined => {
  if (!parentName) return undefined;

  const parentMetadata = getElementMetadata(elements, parentName);
  if (!parentMetadata?.contentModel) return undefined;

  const normalizedChild = normalizeElementName(childName).toLowerCase();
  const maximum = childMaximumInParticle(parentMetadata.contentModel, normalizedChild);

  return Number.isFinite(maximum) ? maximum : null;
};

export const isElementRepeatable = (
  elements: ElementMetadataIndex | null | undefined,
  childName: string,
  parentName?: string | null,
): boolean => {
  const maximum = getChildMaximumOccurrences(elements, parentName, childName);

  if (maximum !== undefined) {
    return maximum === null || maximum > 1;
  }

  return legacyRepeatable(getElementMetadata(elements, childName));
};
