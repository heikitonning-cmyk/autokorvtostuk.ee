# Kohalik testkeskkond

Kogu andmebaas ehitatakse repo migratsioonidest mällu (PGlite) koos päris õiguste ja RLS-iga.
Näidisandmed on väljamõeldud. E-kirju, arveid ega e-arveldaja päringuid ei saadeta.

    npm run testenv            # API aadressil http://127.0.0.1:54321
    # .env.local:
    # NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
    # NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_local_test_only
    npm run build && npm start

Kasutajad (parool test1234): juht@test.local, tostuk@test.local, tooline@test.local.

Repos puuduvad kolm tootmisosa (ai_manager skeem, job_invoice_delivery, job_rik_state). Siin on neist minimaalne asendus.
