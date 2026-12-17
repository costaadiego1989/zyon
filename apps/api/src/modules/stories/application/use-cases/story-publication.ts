import { BadRequestException } from "@nestjs/common";

export function storyPublication(input: { internalName?: string; isPublished?: boolean }, creating: boolean) {
  const { internalName, isPublished } = input;
  if (creating || internalName !== undefined) {
    if (typeof internalName !== "string" || !internalName.trim() || internalName.trim().length > 160) {
      throw new BadRequestException("story_internal_name_invalid");
    }
  }
  if (isPublished !== undefined && typeof isPublished !== "boolean") {
    throw new BadRequestException("story_publication_invalid");
  }
  return {
    ...(internalName !== undefined && { internalName: internalName.trim() }),
    ...(isPublished !== undefined && { isPublished }),
  };
}
