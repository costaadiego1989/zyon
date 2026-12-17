import { lockCatalogMerchant } from "../../../../shared/persistence/catalog-stock-ledger.js";
import { enqueueCanonicalPublicBusinessSources } from "../../../graph-rag/infrastructure/public-business-write.js";
import { transferDestination, type CategoryDeletion } from "./category-deletion.js";
import { Injectable, Inject, NotFoundException } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";

@Injectable()
export class DeleteCategoryUseCase {

  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async execute(merchantId: string, categoryId: string, confirmation?: CategoryDeletion): Promise<void> {
    await this.prisma.$transaction(async tx => {
      await lockCatalogMerchant(tx, merchantId);
      // Serialize foreign-key assignments to this parent while validating the confirmed impact.
      await tx.$queryRaw`SELECT id FROM product_categories WHERE id = ${categoryId} AND merchant_id = ${merchantId} FOR UPDATE`;
      const tree = await tx.productCategory.findMany({ where: { merchantId }, select: { id: true, parentId: true } });
      if (!tree.some(item => item.id === categoryId)) throw new NotFoundException("category_not_found");
      const products = await tx.product.findMany({
        where: { merchantId, categoryId, deletedAt: null }, select: { id: true, type: true },
      });
      const destination = transferDestination(categoryId, tree, products, confirmation);
      const affected = products.filter(product => product.type === "service");
      await tx.productCategory.updateMany({ where: { merchantId, parentId: categoryId }, data: { parentId: destination } });
      await tx.product.updateMany({ where: { merchantId, categoryId, deletedAt: null }, data: { categoryId: destination } });
      await tx.productCategory.delete({ where: { id: categoryId, merchantId } });
      await enqueueCanonicalPublicBusinessSources(tx, merchantId, affected.map(row => ({ sourceType: "service", sourceId: row.id })));
    });
  }
}
