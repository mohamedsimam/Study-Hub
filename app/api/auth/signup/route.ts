import { NextResponse } from "next/server";
import { handleApiError, requireAuthorized } from "@/lib/api/route-helpers";
import {
  createSessionToken,
  SESSION_COOKIE_NAME,
  SESSION_COOKIE_OPTIONS,
  shouldUseSecureCookie,
} from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import type { Gender } from "@/types";

export async function POST(req: Request) {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;

  try {
    const body = (await req.json()) as {
      email?: string;
      password?: string;
      fullName?: string;
      address?: string;
      phoneNo?: string;
      zipCode?: string;
      school?: string;
      gender?: string;
      dateOfBirth?: string;
      nic?: string;
    };

    const gender = body.gender === "Female" ? "Female" : body.gender === "Male" ? "Male" : null;
    if (!gender) {
      throw new Error("Please select Male or Female.");
    }

    const profile = await getRepository().signupProfile({
      email: body.email ?? "",
      password: body.password ?? "",
      fullName: body.fullName ?? "",
      address: body.address ?? "",
      phoneNo: body.phoneNo ?? "",
      zipCode: body.zipCode ?? "",
      school: body.school ?? "",
      gender: gender as Gender,
      dateOfBirth: body.dateOfBirth ?? "",
      nic: body.nic ?? "",
    });

    const token = createSessionToken(profile.id, profile.email);
    const res = NextResponse.json({ profile }, { status: 201 });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      ...SESSION_COOKIE_OPTIONS,
      secure: shouldUseSecureCookie(req),
    });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
