import { preload } from "react-dom";
import { LandingPage } from "@/components/landing/homepage";
import "@/components/landing/landing.css";

export default function Home() {
  preload("/media/prism.webp", { as: "image", type: "image/webp", fetchPriority: "high" });
  return <LandingPage />;
}
