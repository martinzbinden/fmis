# Syncbare Tabellen und ihre Spalten, wie in schema/SYNC_API.md dokumentiert.
# Diese Registry treibt die generischen Sync-Endpunkte (push/pull) an.

SYNC_TABLES: dict[str, list[str]] = {
    "animals": [
        "id", "ear_tag", "name", "breed_code", "birth_date", "sex", "status",
        "entry_date", "exit_date", "notes", "updated_at", "deleted_at", "lauf_nr",
    ],
    "milk_tests": [
        "id", "animal_id", "test_date", "calving_date", "lactation_number",
        "milk_kg", "fat_pct", "protein_pct", "lactose_pct", "cell_count",
        "urea_mg_dl", "updated_at", "deleted_at",
        "milk_morning_kg", "milk_evening_kg", "sample_persistency", "bhb_mmol", "acetone_mmol",
    ],
    "lactations": [
        "id", "animal_id", "lactation_number", "calving_date", "closure_type",
        "days_in_milk", "milk_kg", "fat_kg", "fat_pct", "protein_kg",
        "protein_pct", "updated_at", "deleted_at", "cell_count", "persistency",
    ],
    "milking_banks": [
        "id", "session_date", "bank_number", "capacity", "opened_at", "closed_at",
        "notes", "updated_at", "deleted_at",
    ],
    "milking_slots": [
        "id", "bank_id", "position", "original_position", "transponder", "ear_tag",
        "animal_id", "weighed", "notes", "read_at", "updated_at", "deleted_at", "milk_kg", "no_weigh",
    ],
    "treatment_templates": [
        "id", "title", "body_system", "diagnosis", "diagnosis_code", "items", "supplier", "notes", "sort_order",
        "updated_at", "deleted_at",
    ],
    "pedigree": [
        "id", "animal_key", "ear_tag", "sire_key", "dam_key", "breed_code", "name",
        "birth_date", "sex", "source", "updated_at", "deleted_at",
    ],
    "matings": [
        "id", "animal_id", "service_date", "service_to", "kind", "seq", "sire_key",
        "sire_ear_tag", "sire_name", "sire_breed", "source", "import_key", "notes",
        "updated_at", "deleted_at", "marker_color",
    ],
    "pregnancy_checks": [
        "id", "animal_id", "check_date", "result", "weeks", "source", "notes", "recorded_at",
        "created_by", "updated_at", "deleted_at", "round_id", "examiner", "method", "duration_unit",
    ],
    "births": [
        "id", "dam_id", "birth_date", "parity", "sire_key", "sire_ear_tag", "sire_name",
        "ease", "conception_date", "source", "import_key", "notes", "updated_at", "deleted_at", "sire_chosen",
    ],
    "birth_offspring": [
        "id", "birth_id", "ear_tag", "animal_key", "sex", "stillborn", "died_24h",
        "birth_weight_kg", "import_key", "updated_at", "deleted_at", "died_on", "loss_cause", "defects", "loss_note", "tvd_reported_on",
        "color", "tail_length_cm",
    ],
    "animal_journal": [
        "id", "animal_id", "entry_date", "source", "text", "ref_id", "updated_at", "deleted_at",
        "category", "diagnosis", "medication", "dose", "withdrawal_milk_days",
        "withdrawal_meat_days", "administered_by",
        "ear_tag", "animal_name", "treatment_time", "last_date", "applications", "supplier",
        "body_system", "withdrawal_factor", "release_milk_date", "release_meat_date",
        "critical_antibiotic", "antibiogram", "case_id", "import_key", "corrects_id", "diagnosis_code", "offspring_id",
    ],
    "ear_tag_stock": ["id", "ear_tag", "animal_key", "tag_type", "stock_date", "updated_at", "deleted_at"],
    "watchlists": ["id", "name", "color", "notes", "created_by", "created_at", "archived_at", "updated_at", "deleted_at"],
    "watchlist_entries": ["id", "list_id", "animal_id", "reason", "added_by", "added_at", "done_at", "updated_at", "deleted_at"],
    "journal_photos": [
        "id", "animal_id", "journal_id", "case_id", "taken_at", "content_type", "size_bytes", "width", "height",
        "caption", "created_by", "updated_at", "deleted_at", "claw_exam_id",
    ],
    "reminders": [
        "id", "animal_id", "case_id", "due_date", "title", "done_at", "done_by", "created_by", "created_at",
        "updated_at", "deleted_at",
    ],
    "claw_exams": [
        "id", "animal_id", "exam_date", "round_id", "examiner", "locomotion", "trimmed", "treatment", "notes",
        "source", "recorded_at", "created_by", "updated_at", "deleted_at",
    ],
    "claw_findings": ["id", "exam_id", "animal_id", "foot", "claw", "code", "grade", "zone", "updated_at", "deleted_at"],
    "breeding_values": [
        "id", "animal_id", "eval_date", "trait", "value", "reliability", "base",
        "import_key", "updated_at", "deleted_at",
    ],
    "pedigree_breeding_values": [
        "id", "animal_key", "eval_date", "trait", "value", "reliability", "source",
        "import_key", "updated_at", "deleted_at",
    ],
    "pedigree_info": [
        "id", "animal_key", "color", "maedi_visna", "ccr5", "scrapie", "parasite_resistance", "offspring_male", "offspring_female", "offspring_total", "offspring_breeding", "document_date", "source", "updated_at", "deleted_at",
    ],
    "conformation_scores": [
        "id", "animal_key", "score_date", "kind", "age_class", "format", "fundament", "udder", "teats", "wool", "total", "defects", "remarks", "document_date", "source", "import_key", "updated_at", "deleted_at",
    ],
    "pedigree_performance": [
        "id", "animal_key", "kind", "lactation_number", "calving_date", "age", "test_type", "count", "interval_days", "days", "milk_kg", "fat_pct", "fat_kg", "protein_pct", "protein_kg", "cell_count", "persistency", "document_date", "source", "import_key", "updated_at", "deleted_at",
    ],
    "weanings": [
        "id", "offspring_id", "animal_id", "wean_date", "herd_group", "notes", "created_by", "updated_at", "deleted_at", "reason",
    ],
    "animal_weights": [
        "id", "animal_id", "offspring_id", "weigh_date", "weight_kg", "notes", "created_by", "updated_at", "deleted_at",
    ],
    "stall_decisions": [
        "id", "step", "offspring_id", "animal_id", "decision", "decided_on", "until", "notes", "created_by", "updated_at", "deleted_at",
    ],
    "culling_marks": [
        "id", "animal_id", "mark", "marked_on", "notes", "created_by", "updated_at", "deleted_at",
    ],
    "lamb_selection": [
        "id", "animal_key", "offspring_id", "leaning", "purpose", "decided_on", "notes", "updated_at", "deleted_at",
    ],
    "carcass_estimates": [
        "id", "animal_id", "estimate_date", "kind", "method", "basis", "weight_kg", "girth_cm", "fleshiness", "fat_class",
        "notes", "created_by", "updated_at", "deleted_at",
    ],
    "yogurt_batches": [
        "id", "batch_date", "target_kg", "factor", "criterion", "milk_kg", "fat_pct", "protein_pct", "cell_count",
        "cows", "notes", "created_by", "updated_at", "deleted_at",
    ],
    "milk_tank_events": [
        "id", "event_date", "occurred_at", "kind", "total_kg", "tank_kg", "withdrawn_kg", "purpose", "delivered_kg",
        "reporter_name", "reporter_email", "source", "notes", "created_at", "updated_at", "deleted_at",
    ],
    "board_views": ["id", "name", "owner", "shared", "settings", "created_by", "updated_at", "deleted_at"],
    "movement_docs": [
        "id", "doc_date", "purpose", "destination", "animals", "animal_count", "tvd_reported_on", "notes",
        "created_by", "updated_at", "deleted_at",
    ],
    "data_history": [
        "id", "table_name", "row_id", "action", "changed_by", "changed_at",
        "snapshot", "updated_at",
    ],
}

# Ordnet jede Sync-Tabelle einem Berechtigungsbereich zu (siehe
# core/backend/fmis_core/schema/0001_core.sql für die Rollen/Permissions
# selbst). Treibt die Rechteprüfung in sync.py an: push braucht
# "<area>:write", pull liefert eine Tabelle nur mit "<area>:read".
# Modul-präfixiert (seit dem Merge zu einer App) — verhindert, dass z.B.
# "animals:read" mit livestock's gleichnamiger, aber andersartiger Tabelle
# kollidiert.
#
# Als Funktion statt fixem Dict, weil dieses Modul mehrfach instanziert
# werden kann (siehe module_registry.py, ModuleSpec.source) — jede Instanz
# (z.B. "dairy" für Kühe, "dairy_schafe" für Schafe) bekommt ihren eigenen
# Rechte-Prefix, obwohl beide dieselben Tabellen/Spalten verwenden.
def table_area(key: str) -> dict[str, str]:
    return {
        "animals": f"{key}:animals",
        "milk_tests": f"{key}:milk",
        "lactations": f"{key}:milk",
        "milking_banks": f"{key}:milk",
        "milking_slots": f"{key}:milk",
        "animal_journal": f"{key}:animals",
        "treatment_templates": f"{key}:animals",
        "pedigree": f"{key}:animals",
        "matings": f"{key}:animals",
        "births": f"{key}:animals",
        "pregnancy_checks": f"{key}:animals",
        "birth_offspring": f"{key}:animals",
        "ear_tag_stock": f"{key}:animals",
        "watchlists": f"{key}:animals",
        "watchlist_entries": f"{key}:animals",
        "reminders": f"{key}:animals",
        "journal_photos": f"{key}:animals",
        "claw_exams": f"{key}:animals",
        "claw_findings": f"{key}:animals",
        "breeding_values": f"{key}:animals",
        "lamb_selection": f"{key}:animals",
        "animal_weights": f"{key}:animals",
        "weanings": f"{key}:animals",
        "stall_decisions": f"{key}:animals",
        "culling_marks": f"{key}:animals",
        "pedigree_breeding_values": f"{key}:animals",
        "pedigree_info": f"{key}:animals",
        "conformation_scores": f"{key}:animals",
        "pedigree_performance": f"{key}:animals",
        "carcass_estimates": f"{key}:animals",
        "yogurt_batches": f"{key}:milk",
        "milk_tank_events": f"{key}:milk",
        "board_views": f"{key}:animals",
        "movement_docs": f"{key}:animals",
        "data_history": f"{key}:history",
    }

# Erfassungen mit Korrekturfrist (core/backend/fmis_core/sync_push.py): wer das Recht
# «core:korrektur:write» nicht hat (Rolle Mitarbeit), ändert oder storniert sie nur
# in den ersten 10 Minuten nach dem Eintrag. Bewusst nur einmalige Einträge, nicht
# Stammdaten und nicht Zeilen, die im Alltag laufend nachgeführt werden (Tagesmeldung,
# Wägesitzung, Spuren).
FRIST_TABLES: set[str] = {"matings", "births", "birth_offspring", "animal_journal", "pregnancy_checks", "claw_exams", "claw_findings", "weanings", "animal_weights", "carcass_estimates"}
# Im Journal nur selbst erfasste Einträge: Notizen der Milchwägung (source 'milchwaegung')
# werden dort bei jeder Änderung der Wägenotiz nachgeführt, Importe sind dem Büro vorbehalten.
FRIST_FILTERS: dict[str, str] = {"animal_journal": "source = 'manual'"}
