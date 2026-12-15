import "./style.css";
import { Shell } from "../components/shared";
export const metadata = { title: "Let Me Cook" };

export default function RootLayout({
  children,
}: {
  children: import("react").ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
