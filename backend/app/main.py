import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from core.backend.fmis_core import admin as core_admin
from core.backend.fmis_core import auth as core_auth
from core.backend.fmis_core import device_sessions as core_device_sessions
from core.backend.fmis_core import modules_admin
from core.backend.fmis_core import notifications as core_notifications
from core.backend.fmis_core import user_links as core_user_links
from core.backend.fmis_core import reader_scan as core_reader_scan
from core.backend.fmis_core import release as core_release
from core.backend.fmis_core import mailbox as core_mailbox
from core.backend.fmis_core.ki import verwaltung as core_ki_verwaltung
from core.backend.fmis_core.ki import zugang as core_ki_zugang
from core.backend.fmis_core.db import close_pools, get_pool, open_pools, run_migrations
from core.backend.fmis_core.module_registry import MODULE_SPECS
from core.backend.fmis_core.modules_admin import require_module_enabled
from modules.dairy.backend.app import dev_seed as dairy_dev_seed
from modules.dairy.backend.app import mail_fertalys as dairy_mail_fertalys
from modules.dairy.backend.app import milk_public as dairy_milk_public
from modules.dairy.backend.app import photos as dairy_photos
from modules.dairy.backend.app import reader as dairy_reader
from modules.dairy.backend.app import sync as dairy_sync
from modules.fields.backend.app import dev_seed as fields_dev_seed
from modules.fields.backend.app import sync as fields_sync
from modules.livestock.backend.app import dev_seed as livestock_dev_seed
from modules.tiere.backend.app import dev_seed as tiere_dev_seed
from modules.tiere.backend.app import documents as tiere_documents
from modules.livestock.backend.app import proviande as livestock_proviande
from modules.livestock.backend.app import reader as livestock_reader
from modules.livestock.backend.app import sync as livestock_sync
from modules.betrieb.backend.app import duty_feed as betrieb_duty_feed
from modules.betrieb.backend.app import live_positions as betrieb_live_positions
from modules.betrieb.backend.app import machine_files as betrieb_machine_files
from modules.betrieb.backend.app import photos as betrieb_photos
from modules.betrieb.backend.app import shop as betrieb_shop
from modules.betrieb.backend.app import school_timetable as betrieb_school
from modules.betrieb.backend.app import sync as betrieb_sync
from modules.tiere.backend.app import reader_database as tiere_reader_database
from modules.tiere.backend.app import reader_lists as tiere_reader_lists
from modules.tiere.backend.app import reader_pools as tiere_reader_pools
from modules.tiere.backend.app import sync as tiere_sync
from modules.bau.backend.app import sync as bau_sync
from modules.wiesenjournal.backend.app import fertilization as wiesenjournal_fertilization
from modules.wiesenjournal.backend.app import inventar_export as wiesenjournal_inventar
from modules.wiesenjournal.backend.app import parcels_import as wiesenjournal_parcels_import
from modules.wiesenjournal.backend.app import reports as wiesenjournal_reports
from modules.wiesenjournal.backend.app import sync as wiesenjournal_sync

# Zuordnung ModuleSpec.source -> Router-Factory (nimmt den Instanz-Key,
# gibt einen frischen APIRouter zurück). Keyed by SOURCE statt KEY, weil ein
# Modul mehrfach instanziert werden kann (siehe module_registry.py) — z.B.
# "dairy" für sowohl den Key "dairy" (Kühe) als auch "dairy_schafe" (Schafe).
# Module ohne eigene Factory (noch keine Instanzierung gebraucht) werden
# hier einfach auf ihren bisherigen Singleton-Router "zurückgebogen".
_MODULE_ROUTER_FACTORIES = {
    "livestock": lambda key: livestock_sync.router,
    "dairy": dairy_sync.build_router,
    "fields": lambda key: fields_sync.router,
    "wiesenjournal": lambda key: wiesenjournal_sync.router,
    "betrieb": lambda key: betrieb_sync.router,
    "tiere": lambda key: tiere_sync.router,
    "bau": lambda key: bau_sync.router,
}


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Pools für 'public' + jedes Modul vorab registrieren, damit open_pools()
    # sie alle findet — die Sync-Router selbst rufen get_pool(key) bereits
    # beim Import auf (siehe modules/*/backend/app/sync.py), das hier stellt
    # zusätzlich sicher, dass auch 'public' offen ist, bevor run_migrations()
    # läuft.
    get_pool("public")
    for spec in MODULE_SPECS:
        get_pool(spec.key)
    await open_pools()
    await run_migrations()
    # Nur lokal (DEV_SEED=true in .env): Testdaten, damit sich die Module
    # ohne echte Tiere durchspielen lassen. Auf dem Server nie gesetzt.
    if os.environ.get("DEV_SEED") == "true":
        created = await livestock_dev_seed.seed_if_empty(get_pool("livestock"))
        if created:
            logging.getLogger("uvicorn.error").info("DEV_SEED: %s Testtiere im Mastplaner angelegt", created)
        if any(spec.key == "fields" for spec in MODULE_SPECS):
            parcels = await fields_dev_seed.seed_if_empty(get_pool("fields"))
            if parcels:
                logging.getLogger("uvicorn.error").info("DEV_SEED: %s Test-Kulturen in den Kulturen angelegt", parcels)
        groups = await tiere_dev_seed.seed_if_empty(get_pool("tiere"))
        if groups:
            logging.getLogger("uvicorn.error").info("DEV_SEED: %s Testgruppen in den Tiergruppen angelegt", groups)
        if any(spec.key == "dairy_schafe" for spec in MODULE_SPECS):
            ewes = await dairy_dev_seed.seed_if_empty(get_pool("dairy_schafe"))
            if ewes:
                logging.getLogger("uvicorn.error").info("DEV_SEED: %s Test-Auen und -Lämmer bei den Milchschafen angelegt", ewes)
        if any(spec.key == "dairy" for spec in MODULE_SPECS):
            cows = await dairy_dev_seed.seed_cattle_if_empty(get_pool("dairy"))
            if cows:
                logging.getLogger("uvicorn.error").info("DEV_SEED: %s Testkühe (Fleischwert) bei den Milchkühen angelegt", cows)
    # Schultage aus dem Stundenplan, jede Nacht (modules/betrieb/backend/app/school_timetable.py)
    school = asyncio.create_task(betrieb_school.nightly())
    # Proviande-Wochenpreise, alle paar Stunden (modules/livestock/backend/app/proviande.py)
    proviande = asyncio.create_task(livestock_proviande.periodic())
    # Neue Gruppen im Speicher des Lesegeräts zum Import vorschlagen (modules/tiere/backend/app/reader_pools.py)
    reader_pools = asyncio.create_task(tiere_reader_pools.periodic())
    # Shop-Anfragen abholen (modules/betrieb/backend/app/shop.py; nur wenn eingerichtet)
    shop = asyncio.create_task(betrieb_shop.periodic())
    # Mail-Abruf (core/backend/fmis_core/mailbox.py; nur wenn eingerichtet, nicht in der Testumgebung)
    mail = asyncio.create_task(core_mailbox.periodic())
    # KI-Schnittstelle /mcp (core/backend/fmis_core/ki/): Rolle fmis_ki nach den Migrationen einrichten, MCP-Sitzungen
    async with core_ki_zugang.lebenszyklus():
        yield
    mail.cancel()
    shop.cancel()
    school.cancel()
    proviande.cancel()
    reader_pools.cancel()
    await close_pools()


app = FastAPI(title="FMIS Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Familienbetrieb-Tool, per Login geschützt; für LAN/PWA-Zugriff offen.
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(core_auth.router)
app.include_router(core_device_sessions.router)
app.include_router(core_admin.router)
app.include_router(modules_admin.router)
app.include_router(core_notifications.router)
app.include_router(core_user_links.router)
app.include_router(core_release.router)
app.include_router(core_mailbox.router)
app.include_router(core_reader_scan.router)
# KI-Zugang im Profil (Schlüssel) und die Schnittstelle selbst; /mcp prüft Netz und Schlüssel selbst (ki/zugang.py)
app.include_router(core_ki_verwaltung.router)
app.add_route("/mcp", core_ki_zugang.KiZugang(), include_in_schema=False)

for _spec in MODULE_SPECS:
    app.include_router(
        _MODULE_ROUTER_FACTORIES[_spec.source](_spec.key),
        prefix=f"/{_spec.key}",
        dependencies=[Depends(require_module_enabled(_spec.key))],
    )
    # APR600-Leser (siehe core/backend/fmis_core/agrident.py): nur dairy-
    # Instanzen bekommen die Live-Melkliste; livestock ist nicht instanziert
    # und wird separat unten gemountet (Datenpool-Import, kein Loop nötig).
    if _spec.source == "dairy":
        app.include_router(
            dairy_reader.build_reader_router(_spec.key),
            prefix=f"/{_spec.key}",
            dependencies=[Depends(require_module_enabled(_spec.key))],
        )
        # FERTALYS-Resultate aus dem Mail-Abruf (nur Rindvieh, Schafe sind dairy_schafe)
        if _spec.key == "dairy":
            core_mailbox.register(dairy_mail_fertalys.fertalys_handler(_spec.key))
        # Fotos zu Journal-Einträgen (Inhalt nur auf dem Server, Angaben per Sync)
        app.include_router(
            dairy_photos.build_photo_router(_spec.key),
            prefix=f"/{_spec.key}",
            dependencies=[Depends(require_module_enabled(_spec.key))],
        )
        # Milchmeldung: Link verwalten (Admins) und melden OHNE Anmeldung, der geheime Link ist der Schutz
        app.include_router(
            dairy_milk_public.build_link_router(_spec.key),
            prefix=f"/{_spec.key}",
            dependencies=[Depends(require_module_enabled(_spec.key))],
        )
        app.include_router(dairy_milk_public.build_public_router(_spec.key), prefix=f"/{_spec.key}")

# Zusätzliche Router, bewusst nicht Teil von _MODULE_ROUTERS/der Schleife
# oben (die von "ein Router pro Modul" ausgeht): wiesenjournal's
# Jahresauswertung (verschneidet gegen fields.field_declarations) und
# livestock's APR600-Datenpool-Import (Gruppen-Ohrmarken vom Leser).
app.include_router(
    tiere_reader_pools.router,
    prefix="/tiere",
    dependencies=[Depends(require_module_enabled("tiere"))],
)
# Link-Liste (Ohrmarke → VID) direkt aufs Lesegerät senden (modules/tiere/backend/app/reader_lists.py)
app.include_router(
    tiere_reader_lists.router,
    prefix="/tiere",
    dependencies=[Depends(require_module_enabled("tiere"))],
)
# Merkblätter (PDF) der Instanz, z.B. Nutztiertransporte (modules/tiere/backend/app/documents.py)
app.include_router(
    tiere_documents.router,
    prefix="/tiere",
    dependencies=[Depends(require_module_enabled("tiere"))],
)
# Tierinfos als Datenbank aufs Lesegerät (modules/tiere/backend/app/reader_database.py)
app.include_router(
    tiere_reader_database.router,
    prefix="/tiere",
    dependencies=[Depends(require_module_enabled("tiere"))],
)
app.include_router(
    wiesenjournal_reports.router,
    prefix="/wiesenjournal",
    dependencies=[Depends(require_module_enabled("wiesenjournal"))],
)
# Futterlager-Bestand für die Buchhaltung: ohne Anmeldung, prüft Netz, Token und Modul selbst (docs/inventar-export.md)
app.include_router(wiesenjournal_inventar.router, prefix="/wiesenjournal")
app.include_router(
    wiesenjournal_parcels_import.router,
    prefix="/wiesenjournal",
    dependencies=[Depends(require_module_enabled("wiesenjournal"))],
)
app.include_router(
    wiesenjournal_fertilization.router,
    prefix="/wiesenjournal",
    dependencies=[Depends(require_module_enabled("wiesenjournal"))],
)
app.include_router(
    livestock_proviande.router,
    prefix="/livestock",
    dependencies=[Depends(require_module_enabled("livestock"))],
)
app.include_router(
    betrieb_machine_files.router,
    prefix="/betrieb",
    dependencies=[Depends(require_module_enabled("betrieb"))],
)
# Shop-Anbindung: Anfragen → Arbeiten, Lieferschein (modules/betrieb/backend/app/shop.py)
app.include_router(
    betrieb_shop.router,
    prefix="/betrieb",
    dependencies=[Depends(require_module_enabled("betrieb"))],
)
# Wer ist gerade wo: letzte Position je Gerät mit laufender Aufzeichnung, nur im Speicher
# (modules/betrieb/backend/app/live_positions.py)
app.include_router(
    betrieb_live_positions.router,
    prefix="/betrieb",
    dependencies=[Depends(require_module_enabled("betrieb"))],
)
# Fotos zu Arbeiten und Betriebsjournal (Dateien, core/backend/fmis_core/photo_files.py)
app.include_router(
    betrieb_photos.router,
    prefix="/betrieb",
    dependencies=[Depends(require_module_enabled("betrieb"))],
)
app.include_router(
    betrieb_duty_feed.router,
    prefix="/betrieb",
    dependencies=[Depends(require_module_enabled("betrieb"))],
)
# Kalender-Abo der Dienste: ohne Anmeldung, der geheime Link ist der Schutz
app.include_router(betrieb_duty_feed.public_router, prefix="/betrieb")
app.include_router(
    betrieb_school.router,
    prefix="/betrieb",
    dependencies=[Depends(require_module_enabled("betrieb"))],
)
app.include_router(
    livestock_reader.router,
    prefix="/livestock",
    dependencies=[Depends(require_module_enabled("livestock"))],
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
