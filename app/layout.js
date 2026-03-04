import "./globals.css";

export const metadata = {
  title: "StockSnap",
  description: "Scan receipts. Spot price changes. Save money.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
