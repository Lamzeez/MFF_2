import React from "react";
import { Redirect } from "expo-router";
import LandingPage from "../components/portal/LandingPage";
import { useActivePortalSession } from "../context/SessionContext";

export default function WelcomePage() {
  const { activeScope, homeHref } = useActivePortalSession();

  if (activeScope && homeHref) {
    return <Redirect href={homeHref as any} />;
  }

  return <LandingPage />;
}
