import { ConflictException } from "@nestjs/common";
import { createHash } from "node:crypto";

export type CategoryDeletion = { destination_id?: string; impact?: string };

export function deletionImpact(sourceId: string, children: { id: string }[], products: { id: string }[]) {
  const ids = (items: { id: string }[]) => items.map(item => item.id).sort();
  return createHash("sha256").update(JSON.stringify([sourceId, ids(children), ids(products)])).digest("hex");
}

export function transferDestination(
  sourceId: string,
  tree: { id: string; parentId: string | null }[],
  products: { id: string }[],
  confirmation?: CategoryDeletion,
): string | null {
  const children = tree.filter(item => item.parentId === sourceId);
  if (confirmation?.impact !== deletionImpact(sourceId, children, products)) {
    if (children.length || products.length || confirmation?.impact) throw new ConflictException("category_impact_changed");
  }
  if (!children.length && !products.length) return null;
  const destination = confirmation?.destination_id;
  const parents = new Map(tree.map(item => [item.id, item.parentId]));
  if (!destination || !parents.has(destination)) throw new ConflictException("category_destination_invalid");
  const seen = new Set([sourceId]);
  for (let id: string | null = destination; id !== null; id = parents.get(id) ?? null) {
    if (seen.has(id) || !parents.has(id)) throw new ConflictException("category_destination_invalid");
    seen.add(id);
  }
  return destination;
}
