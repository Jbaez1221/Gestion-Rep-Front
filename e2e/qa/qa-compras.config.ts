import base from './qa.config';

/** Igual que qa.config.ts, con carpeta de resultados propia (otras áreas de QA corren en paralelo). */
export default {
  ...base,
  outputDir: '/tmp/repuestos-qa-resultados-compras',
  use: { ...base.use, trace: 'off' as const, actionTimeout: 20_000 },
};
