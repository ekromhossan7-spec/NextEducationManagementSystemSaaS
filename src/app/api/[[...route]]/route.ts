import type { NextRequest } from 'next/server';
import { dispatchApiRequest } from '../_backend/app';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return dispatchApiRequest(req);
}

export async function POST(req: NextRequest) {
  return dispatchApiRequest(req);
}

export async function PUT(req: NextRequest) {
  return dispatchApiRequest(req);
}

export async function PATCH(req: NextRequest) {
  return dispatchApiRequest(req);
}

export async function DELETE(req: NextRequest) {
  return dispatchApiRequest(req);
}
