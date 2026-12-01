/**
 * ดึงข้อมูลไดรฟ์ตามสิทธิ์ของผู้ใช้ — ใช้ร่วมกันระหว่าง API และหน้าเว็บ
 *
 * แยกจาก lib/drive.js เพราะไฟล์นั้นเป็นกติกาล้วน ๆ (ไม่แตะฐานข้อมูล) จึง import
 * เข้าไปใช้ฝั่ง client ได้ ส่วนไฟล์นี้แตะ Prisma จึงใช้ได้เฉพาะฝั่งเซิร์ฟเวอร์
 */

import { prisma } from './db';
import { can, scopeOf } from './rbac';
import { accessOf, expandFolderShares, breadcrumbOf } from './drive';

const FILE_SELECT = {
  id: true,
  companyId: true,
  title: true,
  storageKey: true,
  mimeType: true,
  fileSize: true,
  folderId: true,
  ownerUserId: true,
  visibility: true,
  category: true,
  expiresAt: true,
  createdAt: true,
  owner: { select: { id: true, fullName: true } },
  uploadedBy: { select: { fullName: true } },
  _count: { select: { shares: true, links: true } },
};

const FOLDER_SELECT = {
  id: true,
  companyId: true,
  name: true,
  parentId: true,
  ownerUserId: true,
  visibility: true,
  colorHex: true,
  createdAt: true,
  owner: { select: { id: true, fullName: true } },
  _count: { select: { documents: true, children: true, shares: true, links: true } },
};

/**
 * บริบทสิทธิ์ของผู้ใช้คนหนึ่ง — คำนวณครั้งเดียวแล้วใช้ซ้ำทั้ง request
 *
 * ต้องแผ่การแชร์โฟลเดอร์ลงลูกหลานก่อน ไม่งั้นไฟล์ที่อยู่ลึกสองชั้นในโฟลเดอร์
 * ที่ถูกแชร์มาจะมองไม่เห็น
 */
export async function driveContext(session) {
  const isAdmin = can(session, 'document.manage');
  // ระดับ "ทุกบริษัท" — คนที่ดูแลทั้งเครือ ไม่ใช่แค่บริษัทตัวเอง (ดู accessOf)
  const adminAllCompanies = isAdmin && scopeOf(session, 'document.manage') === 'all';

  const shares = await prisma.documentShare.findMany({
    where: { sharedWithId: session.sub },
    select: { documentId: true, folderId: true, permission: true },
  });

  const folderRoots = { view: new Set(), edit: new Set() };
  const sharedView = new Set();
  const sharedEdit = new Set();

  for (const s of shares) {
    const bucket = s.permission === 'edit' ? 'edit' : 'view';
    if (s.documentId) (bucket === 'edit' ? sharedEdit : sharedView).add(s.documentId);
    if (s.folderId) folderRoots[bucket].add(s.folderId);
  }

  // โหลดโฟลเดอร์ของทั้งบริษัทเพื่อไล่ต้นไม้ — จำนวนโฟลเดอร์อยู่ระดับหลักร้อย
  // การไล่ในหน่วยความจำจึงถูกกว่าการยิง recursive query หลายรอบ
  const allFolders = await prisma.driveFolder.findMany({
    where: { companyId: session.companyId, deletedAt: null },
    select: { id: true, parentId: true },
  });

  const viewFolders = expandFolderShares(allFolders, folderRoots.view);
  const editFolders = expandFolderShares(allFolders, folderRoots.edit);
  for (const id of viewFolders) sharedView.add(id);
  for (const id of editFolders) sharedEdit.add(id);

  // ไฟล์ที่อยู่ในโฟลเดอร์ที่ถูกแชร์ ได้สิทธิ์ตามโฟลเดอร์นั้น
  const inheritedFiles = await prisma.document.findMany({
    where: {
      deletedAt: null,
      folderId: { in: [...new Set([...viewFolders, ...editFolders])] },
    },
    select: { id: true, folderId: true },
  });
  for (const f of inheritedFiles) {
    if (editFolders.has(f.folderId)) sharedEdit.add(f.id);
    else if (viewFolders.has(f.folderId)) sharedView.add(f.id);
  }

  const favourites = await prisma.driveFavourite.findMany({
    where: { userId: session.sub },
    select: { documentId: true, folderId: true },
  });
  const favouriteIds = new Set(
    favourites.flatMap((f) => [f.documentId, f.folderId].filter(Boolean))
  );

  return { isAdmin, adminAllCompanies, sharedView, sharedEdit, favouriteIds, allFolders };
}

/** ตกแต่งแถวก่อนส่งออก — แนบสิทธิ์ ดาว และชนิด */
function decorate(node, type, session, ctx) {
  const access = accessOf(node, session, ctx);
  return {
    ...node,
    type,
    access,
    isFavourite: ctx.favouriteIds.has(node.id),
    isOwner: node.ownerUserId === session.sub,
  };
}

/**
 * รายการในมุมมองหนึ่ง
 *
 * @param {object} session
 * @param {{view:string, folderId?:string, q?:string, ownerId?:string}} opts
 */
export async function listDrive(session, opts = {}) {
  const ctx = await driveContext(session);
  const view = opts.view ?? 'all';
  const q = opts.q?.trim();

  const nameFilter = q ? { contains: q, mode: 'insensitive' } : undefined;

  // ---- ขอบเขตพื้นฐานของแต่ละมุมมอง ----
  let folderWhere = null;
  let fileWhere = null;
  let breadcrumb = [];

  if (view === 'everyone') {
    if (!ctx.isAdmin) return { error: 'ไม่มีสิทธิ์ดูไดรฟ์ของผู้ใช้ทุกคน' };
    folderWhere = {
      companyId: session.companyId,
      deletedAt: null,
      parentId: opts.folderId ?? null,
      ...(opts.ownerId ? { ownerUserId: opts.ownerId } : {}),
      ...(nameFilter ? { name: nameFilter } : {}),
    };
    fileWhere = {
      companyId: session.companyId,
      deletedAt: null,
      ownerUserId: { not: null },
      folderId: opts.folderId ?? null,
      ...(opts.ownerId ? { ownerUserId: opts.ownerId } : {}),
      ...(nameFilter ? { title: nameFilter } : {}),
    };
  } else if (view === 'personal') {
    folderWhere = {
      ownerUserId: session.sub,
      deletedAt: null,
      parentId: opts.folderId ?? null,
      ...(nameFilter ? { name: nameFilter } : {}),
    };
    fileWhere = {
      ownerUserId: session.sub,
      deletedAt: null,
      folderId: opts.folderId ?? null,
      ...(nameFilter ? { title: nameFilter } : {}),
    };
  } else if (view === 'recent') {
    folderWhere = null;
    fileWhere = {
      deletedAt: null,
      ownerUserId: session.sub,
      ...(nameFilter ? { title: nameFilter } : {}),
    };
  } else if (view === 'favourites') {
    const ids = [...ctx.favouriteIds];
    folderWhere = { id: { in: ids }, deletedAt: null };
    fileWhere = { id: { in: ids }, deletedAt: null };
  } else if (view === 'sharedWithMe') {
    // เฉพาะที่ถูกแชร์มาโดยตรง ไม่รวมลูกหลาน — ไม่งั้นหน้านี้จะรกด้วยไฟล์นับร้อย
    const direct = await prisma.documentShare.findMany({
      where: { sharedWithId: session.sub },
      select: { documentId: true, folderId: true },
    });
    folderWhere = { id: { in: direct.map((d) => d.folderId).filter(Boolean) }, deletedAt: null };
    fileWhere = { id: { in: direct.map((d) => d.documentId).filter(Boolean) }, deletedAt: null };
  } else if (view === 'sharedByMe') {
    const mine = await prisma.documentShare.findMany({
      where: { sharedById: session.sub },
      select: { documentId: true, folderId: true },
    });
    folderWhere = { id: { in: mine.map((d) => d.folderId).filter(Boolean) }, deletedAt: null };
    fileWhere = { id: { in: mine.map((d) => d.documentId).filter(Boolean) }, deletedAt: null };
  } else if (view === 'links') {
    const links = await prisma.documentLink.findMany({
      where: { createdById: session.sub, revokedAt: null },
      select: { documentId: true, folderId: true },
    });
    folderWhere = { id: { in: links.map((l) => l.folderId).filter(Boolean) }, deletedAt: null };
    fileWhere = { id: { in: links.map((l) => l.documentId).filter(Boolean) }, deletedAt: null };
  } else {
    // 'all' — ของตัวเอง + ที่ถูกแชร์มา + ที่เปิดให้ทั้งบริษัท
    const reachableIds = [...new Set([...ctx.sharedView, ...ctx.sharedEdit])];
    const orClause = [
      { ownerUserId: session.sub },
      { id: { in: reachableIds } },
      { companyId: session.companyId, visibility: 'company' },
    ];
    folderWhere = {
      deletedAt: null,
      parentId: opts.folderId ?? null,
      OR: orClause,
      ...(nameFilter ? { name: nameFilter } : {}),
    };
    fileWhere = {
      deletedAt: null,
      folderId: opts.folderId ?? null,
      ownerUserId: { not: null },
      OR: orClause,
      ...(nameFilter ? { title: nameFilter } : {}),
    };
  }

  const [folders, files] = await Promise.all([
    folderWhere
      ? prisma.driveFolder.findMany({
          where: folderWhere,
          select: FOLDER_SELECT,
          orderBy: { name: 'asc' },
          take: 300,
        })
      : Promise.resolve([]),
    prisma.document.findMany({
      where: fileWhere,
      select: FILE_SELECT,
      orderBy: view === 'recent' ? { createdAt: 'desc' } : { title: 'asc' },
      take: view === 'recent' ? 40 : 300,
    }),
  ]);

  if (opts.folderId) {
    breadcrumb = breadcrumbOf(
      opts.folderId,
      await prisma.driveFolder.findMany({
        where: { companyId: session.companyId },
        select: { id: true, name: true, parentId: true },
      })
    );
  }

  // กรองชั้นสุดท้ายด้วย accessOf — where ข้างบนกว้างพอที่จะหลุดบางเคสมาได้
  // (เช่น favourites ที่ถูกยกเลิกการแชร์ไปแล้ว) การกรองซ้ำตรงนี้จึงเป็นด่านที่เชื่อถือได้
  const visibleFolders = folders
    .map((f) => decorate(f, 'folder', session, ctx))
    .filter((f) => f.access.read);
  const visibleFiles = files
    .map((f) => decorate(f, 'file', session, ctx))
    .filter((f) => f.access.read);

  const usage = await prisma.document.aggregate({
    where: { ownerUserId: session.sub, deletedAt: null },
    _sum: { fileSize: true },
    _count: { _all: true },
  });

  return {
    view,
    folderId: opts.folderId ?? null,
    breadcrumb,
    folders: visibleFolders,
    files: visibleFiles,
    isAdmin: ctx.isAdmin,
    adminAllCompanies: ctx.adminAllCompanies,
    usage: {
      bytes: Number(usage._sum.fileSize ?? 0),
      files: usage._count._all,
    },
  };
}

/** ไฟล์หรือโฟลเดอร์หนึ่งชิ้นพร้อมสิทธิ์ — ใช้ก่อนแก้/ลบ/แชร์ */
export async function loadNode(id, session) {
  const ctx = await driveContext(session);

  const [file, folder] = await Promise.all([
    prisma.document.findUnique({ where: { id }, select: FILE_SELECT }),
    prisma.driveFolder.findUnique({ where: { id }, select: FOLDER_SELECT }),
  ]);

  const node = file ?? folder;
  if (!node) return null;

  return {
    node,
    type: file ? 'file' : 'folder',
    access: accessOf(node, session, ctx),
    ctx,
  };
}
