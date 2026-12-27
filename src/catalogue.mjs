import { therapistBonuses } from "./bonus-rules.mjs";
import { projectTherapist } from "./domain.mjs";
import { readPhotoMetadata, withPhotoMetadata } from "./photos.mjs";
import {
  TREATMENT_COLOURS,
  ensureImportedTreatmentColours,
} from "./treatment-colours.mjs";

const all = async (db, sql) => (await db.prepare(sql).all()).results;

/** The team, the rooms and the treatments, as much of them as the account sees. */
export async function readCatalogue(db, user) {
  const owner = user.role === "owner",
    prices = owner || user.role === "reception";
  const readServices = () =>
    all(db, "SELECT * FROM services ORDER BY name,duration");
  const [recoloured, therapists, photos, rooms, saved, bonuses] =
    await Promise.all([
      owner && ensureImportedTreatmentColours(db, user.id),
      // The order of joining gives each person a colour that stays theirs.
      all(
        db,
        "SELECT *,row_number() OVER (ORDER BY created_at,id) AS joined FROM therapists ORDER BY name",
      ),
      readPhotoMetadata(db, "therapists"),
      all(db, "SELECT * FROM rooms ORDER BY id"),
      readServices(),
      owner && therapistBonuses(db),
    ]);
  const services = recoloured ? await readServices() : saved;
  return {
    treatmentColours: TREATMENT_COLOURS,
    therapists: withPhotoMetadata(
      therapists.map((t) => ({
        ...projectTherapist(t, user.role),
        joined: t.joined,
        ...(bonuses && bonuses(t.id)),
      })),
      photos,
    ),
    rooms,
    services: services.map((s) => ({
      id: s.id,
      name: s.name,
      duration: s.duration,
      color: s.color,
      active: !!s.active,
      version: s.version,
      ...(prices && { priceCents: s.price_cents }),
    })),
  };
}
