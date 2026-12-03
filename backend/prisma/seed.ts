import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  // Asegurar que no queden cuentas con rol 'admin' tras la limpieza de producción.
  const removed = await prisma.user.deleteMany({
    where: {
      OR: [{ role: 'admin' }, { email: 'admin@microplan.buap.mx' }],
    },
  });
  console.log(
    `Seed finalizado: cuentas admin deshabilitadas (eliminadas: ${removed.count}). Registra usuarios estándar desde la app.`
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
