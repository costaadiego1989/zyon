import { Injectable, Inject, ConflictException , Logger} from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { CorrelationIdStorage } from "../../../../shared/logger/correlation-id.storage.js";

@Injectable()
export class CreateCategoryUseCase {
  private readonly logger = new Logger(CreateCategoryUseCase.name);

  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async execute(
    merchantId: string,
    data: {
      name: string;
      slug?: string;
      isActive?: boolean;
      parentId?: string;
      description?: string;
      imageUrl?: string;
    },
  ) {
    if (!data.name?.trim()) {
      throw new ConflictException("category_name_required");
    }

    if (data.isActive !== undefined && typeof data.isActive !== "boolean") throw new ConflictException("invalid_category_status");
    const slug = data.slug ?? this.generateSlug(data.name);

    const existing = await this.prisma.productCategory.findUnique({
      where: { merchantId_slug: { merchantId, slug } },
    });

    if (existing) {
      throw new ConflictException("category_slug_already_exists");
    }

    if (data.parentId) {
      const parent = await this.prisma.productCategory.findUnique({
        where: { id: data.parentId },
      });
      if (!parent || parent.merchantId !== merchantId) {
        throw new ConflictException("parent_category_not_found");
      }
    }

    const category = await this.prisma.productCategory.create({
      data: {
        merchantId,
        name: data.name.trim(),
        isActive: data.isActive ?? true,
        slug,
        parentId: data.parentId,
        description: data.description,
        imageUrl: data.imageUrl,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        parentId: true,
        description: true,
        imageUrl: true,
        isActive: true,
        sortOrder: true,
        createdAt: true,
        updatedAt: true,
      },
    }).catch((error: unknown) => {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        throw new ConflictException("category_slug_already_exists");
      }
      throw error;
    });

    return {
      id: category.id,
      name: category.name,
      slug: category.slug,
      parent_id: category.parentId ?? null,
      description: category.description ?? null,
      image_url: category.imageUrl ?? null,
      is_active: category.isActive,
      sort_order: category.sortOrder,
      created_at: category.createdAt.toISOString(),
      updated_at: category.updatedAt.toISOString(),
    };
  }

  private generateSlug(name: string): string {
    return name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim()
      .replace(/\s+/g, "-")
      .replace(/[^a-z0-9-]/g, "");
  }
}
