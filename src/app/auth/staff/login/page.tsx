import type { Metadata } from "next";
import { StaffLoginForm } from "./staff-login-form";

const messagingOnly = process.env.MESSAGING_ONLY_DEPLOYMENT === "true";

export const metadata: Metadata = messagingOnly
  ? {
      title: "Staff Messaging | Ekagra",
      description: "Sign in to Ekagra's secure internal staff messaging workspace.",
    }
  : {
      title: "Staff Access | Ekagra Wound Care EHR",
      description: "Sign in to the Ekagra clinical workspace.",
    };

export default function StaffLoginPage() {
  return <StaffLoginForm messagingOnly={messagingOnly} />;
}
