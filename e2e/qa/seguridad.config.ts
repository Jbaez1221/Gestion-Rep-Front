import base from './qa.config';

/** Igual que qa.config.ts, con carpeta de resultados propia (otras áreas corren en paralelo). */
export default {
  ...base,
  outputDir: '/tmp/repuestos-qa-resultados-seguridad',
  use: { ...base.use, trace: 'off' as const },
};
