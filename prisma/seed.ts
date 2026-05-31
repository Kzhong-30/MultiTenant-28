import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const hashedPassword = await bcrypt.hash('password123', 10);

  const demoTenant = await prisma.tenant.upsert({
    where: { subdomain: 'demo' },
    update: {},
    create: {
      name: 'Demo Company',
      subdomain: 'demo',
      plan: 'pro',
      quota: JSON.stringify({
        maxUsers: 25,
        maxStorageMB: 1000,
        maxApiCallsPerDay: 10000,
      }),
    },
  });

  await prisma.user.upsert({
    where: {
      tenantId_email: {
        tenantId: demoTenant.id,
        email: 'admin@demo.com',
      },
    },
    update: {},
    create: {
      tenantId: demoTenant.id,
      email: 'admin@demo.com',
      password: hashedPassword,
      role: 'admin',
    },
  });

  await prisma.user.upsert({
    where: {
      tenantId_email: {
        tenantId: demoTenant.id,
        email: 'member@demo.com',
      },
    },
    update: {},
    create: {
      tenantId: demoTenant.id,
      email: 'member@demo.com',
      password: hashedPassword,
      role: 'member',
    },
  });

  const acmeTenant = await prisma.tenant.upsert({
    where: { subdomain: 'acme' },
    update: {},
    create: {
      name: 'Acme Inc',
      subdomain: 'acme',
      plan: 'free',
      quota: JSON.stringify({
        maxUsers: 5,
        maxStorageMB: 100,
        maxApiCallsPerDay: 1000,
      }),
    },
  });

  await prisma.user.upsert({
    where: {
      tenantId_email: {
        tenantId: acmeTenant.id,
        email: 'admin@acme.com',
      },
    },
    update: {},
    create: {
      tenantId: acmeTenant.id,
      email: 'admin@acme.com',
      password: hashedPassword,
      role: 'admin',
    },
  });

  console.log('Seed data created successfully!');
  console.log('Demo Tenant: subdomain=demo, admin=admin@demo.com, password=password123');
  console.log('Acme Tenant: subdomain=acme, admin=admin@acme.com, password=password123');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
