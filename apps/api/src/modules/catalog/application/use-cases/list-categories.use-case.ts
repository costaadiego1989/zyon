import { deletionImpact } from "./category-deletion.js";
import { Injectable, Inject , Logger} from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { CorrelationIdStorage } from "../../../../shared/logger/correlation-id.storage.js";

export interface CategoryDTO {
  id: string;
  name: string;
  slug: string;
  parent_id?: string | null;
  description?: string | null;
  image_url?: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  product_count: number;
  deletion_impact: string;
}

@Injectable()
export class ListCategoriesUseCase {
  private readonly logger = new Logger(ListCategoriesUseCase.name);

  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async execute(merchantId: string): Promise<CategoryDTO[]> {
    const categories = await this.prisma.productCategory.findMany({
      where: { merchantId },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
      include: {
        products: { where: { merchantId, deletedAt: null }, select: { id: true } },
        children: { where: { merchantId }, select: { id: true } },
      },
    });

    return categories.map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      parent_id: c.parentId ?? null,
      description: c.description ?? null,
      image_url: c.imageUrl ?? null,
      is_active: c.isActive,
      sort_order: c.sortOrder,
      created_at: c.createdAt.toISOString(),
      updated_at: c.updatedAt.toISOString(),
      product_count: c.products.length,
      deletion_impact: deletionImpact(c.id, c.children, c.products),
    }));
  }
}
