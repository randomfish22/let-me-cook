export const metadata = { title: "Let Me Cook" };

export default function RootLayout({ children }: { children: import("react").ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
