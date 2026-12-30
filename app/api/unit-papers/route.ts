import { NextResponse } from "next/server";
import {
  handleApiError,
  requireAuthenticatedProfile,
} from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";
import type { UnitPaperType } from "@/types";

interface UnitPaperUpsertBody {
  unitId?: string;
  paperType?: UnitPaperType;
  rowIndex?: number;
  paperYear?: string;
  mcqDone?: boolean;
  mcqNumber?: string;
  mcqNote?: string;
  structureDone?: boolean;
  essayDone?: boolean;
  notes?: string;
  entries?: Array<{
    unitId: string;
    paperType: UnitPaperType;
    rowIndex: number;
    paperYear?: string;
    mcqDone?: boolean;
    mcqNumber?: string;
    mcqNote?: string;
    structureDone?: boolean;
    essayDone?: boolean;
    notes?: string;
  }>;
}

export async function PUT(req: Request) {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const body = (await req.json()) as UnitPaperUpsertBody;
    const entries = Array.isArray(body.entries)
      ? body.entries
      : body.unitId && body.paperType && body.rowIndex
        ? [
            {
              unitId: body.unitId,
              paperType: body.paperType,
              rowIndex: body.rowIndex,
              paperYear: body.paperYear,
              mcqDone: body.mcqDone,
              mcqNumber: body.mcqNumber,
              mcqNote: body.mcqNote,
              structureDone: body.structureDone,
              essayDone: body.essayDone,
              notes: body.notes,
            },
          ]
        : [];
    const saved = await getRepository().upsertUnitPaperEntries(
      auth.profile.id,
      entries
    );
    return NextResponse.json({ entries: saved });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  return PUT(req);
}
