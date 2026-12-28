export function createDatabase(o?:{until?:string}):Promise<{db:import('@electric-sql/pglite').PGlite;skipped:{file:string;error:string}[]}>
