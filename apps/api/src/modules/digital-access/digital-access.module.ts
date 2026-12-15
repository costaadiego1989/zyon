import { Module } from "@nestjs/common";
import { PersistenceModule } from "../../shared/persistence/persistence.module.js";
import { DigitalDownloadLinkService } from "../notifications/domain/services/digital-download-link.service.js";
import { DigitalAccessReader } from "./digital-access.reader.js";
@Module({ imports: [PersistenceModule], providers: [DigitalAccessReader,
  { provide: DigitalDownloadLinkService, useFactory: () => new DigitalDownloadLinkService() }], exports: [DigitalAccessReader] })
export class DigitalAccessModule {}
