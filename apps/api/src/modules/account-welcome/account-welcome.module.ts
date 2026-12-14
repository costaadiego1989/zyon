import { Module } from "@nestjs/common";
import { PersistenceModule } from "../../shared/persistence/persistence.module.js";
import { AccountWelcomeQueue } from "./account-welcome.queue.js";
/** Producer only: no dependency on notification transports. */
@Module({ imports: [PersistenceModule], providers: [AccountWelcomeQueue], exports: [AccountWelcomeQueue] })
export class AccountWelcomeModule {}
