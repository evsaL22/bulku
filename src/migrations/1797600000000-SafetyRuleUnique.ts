import { MigrationInterface, QueryRunner } from 'typeorm';

/** Unique (type, phrase, species) tidak menangkap species NULL (NULL dianggap berbeda). Perbaiki dengan indeks ekspresi. */
export class SafetyRuleUnique1797600000000 implements MigrationInterface {
  name = 'SafetyRuleUnique1797600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`DELETE FROM safety_rules a USING safety_rules b
                    WHERE a.id > b.id AND a.type = b.type AND a.phrase = b.phrase AND COALESCE(a.species,'') = COALESCE(b.species,'')`);
    await q.query(`ALTER TABLE "safety_rules" DROP CONSTRAINT "UQ_824dc178d34501e3f1c67e3cb0d"`);
    await q.query(`CREATE UNIQUE INDEX "UQ_safety_rules_phrase" ON "safety_rules" ("type", "phrase", COALESCE("species", ''))`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "UQ_safety_rules_phrase"`);
    await q.query(`ALTER TABLE "safety_rules" ADD CONSTRAINT "UQ_824dc178d34501e3f1c67e3cb0d" UNIQUE ("type", "phrase", "species")`);
  }
}
