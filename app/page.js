"use client";

import { useState, useEffect, useCallback, useRef } from "react";

function parseReceiptWithAI(base64Image, mediaType) {
  return fetch("/api/parse-receipt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ base64: base64Image, mediaType }),
  })
    .then((r) => {
      if (!r.ok) return r.json().then((e) => Promise.reject(new Error(e.error || "API request failed")));
      return r.json();
    });
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      const base64 = result.split(",")[1];
      const mediaType = file.type || "image/jpeg";
      resolve({ base64, mediaType });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function currencySymbol(code) {
  const map = { GBP: "\u00a3", USD: "$", AUD: "A$", EUR: "\u20ac" };
  return map[code] || code + " ";
}

function compareReceipts(older, newer) {
  const changes = [];
  const olderItems = older.items.filter((i) => !i.is_discount);
  const newerItems = newer.items.filter((i) => !i.is_discount);

  for (const newItem of newerItems) {
    let match = null;
    if (newItem.sku) {
      match = olderItems.find((o) => o.sku && o.sku === newItem.sku);
    }
    if (!match) {
      const newName = newItem.name.toLowerCase().trim();
      match = olderItems.find((o) => {
        const oldName = o.name.toLowerCase().trim();
        return oldName === newName || levenshteinSimilarity(oldName, newName) > 0.75;
      });
    }
    if (match) {
      const oldPrice = match.unit_price;
      const newPrice = newItem.unit_price;
      const diff = newPrice - oldPrice;
      const pctChange = oldPrice > 0 ? (diff / oldPrice) * 100 : 0;
      if (Math.abs(diff) > 0.01) {
        changes.push({
          name: newItem.name,
          oldPrice,
          newPrice,
          diff,
          pctChange,
          direction: diff > 0 ? "up" : "down",
        });
      }
    }
  }
  changes.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  return changes;
}

function levenshteinSimilarity(a, b) {
  const matrix = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(matrix[i - 1][j] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j - 1] + cost);
    }
  }
  return 1 - matrix[a.length][b.length] / Math.max(a.length, b.length);
}

const STORAGE_KEY = "stocksnap-receipts";

export default function StockSnap() {
  const [receipts, setReceipts] = useState([]);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState(null);
  const [activeView, setActiveView] = useState("upload");
  const [selectedComparison, setSelectedComparison] = useState(null);
  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        setReceipts(JSON.parse(stored));
      }
    } catch (e) {
      // No stored data yet
    }
  }, []);

  const saveReceipts = useCallback((newReceipts) => {
    setReceipts(newReceipts);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(newReceipts));
    } catch (e) {
      console.error("Storage save failed:", e);
    }
  }, []);

  const handleFile = useCallback(
    async (file) => {
      if (!file) return;
      setError(null);
      setParsing(true);
      try {
        const { base64, mediaType } = await fileToBase64(file);
        const parsed = await parseReceiptWithAI(base64, mediaType);
        const receipt = {
          id: Date.now().toString(),
          uploadedAt: new Date().toISOString(),
          label: parsed.supplier + " \u2014 " + new Date().toLocaleDateString("en-GB"),
          supplier: parsed.supplier,
          currency: parsed.currency || "GBP",
          total: parsed.total,
          data: parsed,
          imagePreview: `data:${mediaType};base64,${base64}`,
        };
        const updated = [...receipts, receipt];
        saveReceipts(updated);
        if (updated.length >= 2) {
          setActiveView("compare");
        } else {
          setActiveView("receipts");
        }
      } catch (e) {
        setError("Failed to parse receipt: " + e.message);
      } finally {
        setParsing(false);
      }
    },
    [receipts, saveReceipts]
  );

  const deleteReceipt = useCallback(
    (id) => {
      const updated = receipts.filter((r) => r.id !== id);
      saveReceipts(updated);
    },
    [receipts, saveReceipts]
  );

  const clearAll = useCallback(() => {
    saveReceipts([]);
    setSelectedComparison(null);
    setActiveView("upload");
  }, [saveReceipts]);

  const comparisons =
    receipts.length >= 2
      ? (() => {
          const pairs = [];
          for (let i = 0; i < receipts.length - 1; i++) {
            for (let j = i + 1; j < receipts.length; j++) {
              const changes = compareReceipts(receipts[i].data, receipts[j].data);
              if (changes.length > 0) {
                pairs.push({ older: receipts[i], newer: receipts[j], changes });
              }
            }
          }
          return pairs;
        })()
      : [];

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <div style={styles.logoRow}>
          <div style={styles.logo}>
            <span style={styles.logoIcon}>{"\u25C9"}</span>
            <span style={styles.logoText}>StockSnap</span>
          </div>
          <span style={styles.badge}>prototype</span>
        </div>
        <p style={styles.tagline}>Scan receipts. Spot price changes. Save money.</p>
      </header>

      <nav style={styles.nav}>
        {["upload", "receipts", "compare"].map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveView(tab)}
            style={{
              ...styles.navBtn,
              ...(activeView === tab ? styles.navBtnActive : {}),
            }}
          >
            {tab === "upload" ? "Scan" : tab === "receipts" ? `Receipts (${receipts.length})` : "Compare"}
          </button>
        ))}
      </nav>

      <main style={styles.main}>
        {activeView === "upload" && (
          <div style={styles.uploadSection}>
            {parsing ? (
              <div style={styles.parsingState}>
                <div style={styles.spinner} />
                <p style={styles.parsingText}>Reading your receipt...</p>
                <p style={styles.parsingSubtext}>Extracting items, prices, and discounts</p>
              </div>
            ) : (
              <>
                <div style={styles.uploadBox}>
                  <div style={styles.uploadIcon}>{"📸"}</div>
                  <p style={styles.uploadTitle}>Scan a receipt</p>
                  <p style={styles.uploadSubtitle}>Take a photo or upload an image of your wholesale receipt</p>
                  <div style={styles.uploadButtons}>
                    <button style={styles.primaryBtn} onClick={() => cameraInputRef.current?.click()}>
                      Take Photo
                    </button>
                    <button style={styles.secondaryBtn} onClick={() => fileInputRef.current?.click()}>
                      Upload Image
                    </button>
                  </div>
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    style={{ display: "none" }}
                    onChange={(e) => handleFile(e.target.files?.[0])}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    style={{ display: "none" }}
                    onChange={(e) => handleFile(e.target.files?.[0])}
                  />
                </div>
                {receipts.length === 0 && (
                  <div style={styles.hint}>
                    <p style={styles.hintTitle}>How it works</p>
                    <div style={styles.steps}>
                      <Step n="1" text="Scan your first receipt today" />
                      <Step n="2" text="Scan another receipt next week" />
                      <Step n="3" text="See exactly which prices went up or down" />
                    </div>
                  </div>
                )}
                {receipts.length === 1 && (
                  <div style={styles.hintSuccess}>
                    <p style={styles.hintTitle}>{"\u2713"} First receipt scanned!</p>
                    <p style={styles.hintText}>
                      Scan your next receipt from the same supplier to see price changes. The more receipts you scan,
                      the more patterns we can spot.
                    </p>
                  </div>
                )}
              </>
            )}
            {error && (
              <div style={styles.error}>
                <p>{error}</p>
                <button style={styles.linkBtn} onClick={() => setError(null)}>
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )}

        {activeView === "receipts" && (
          <div style={styles.receiptsList}>
            {receipts.length === 0 ? (
              <div style={styles.empty}>
                <p style={styles.emptyText}>No receipts yet</p>
                <button style={styles.primaryBtn} onClick={() => setActiveView("upload")}>
                  Scan your first receipt
                </button>
              </div>
            ) : (
              <>
                {receipts.map((r) => (
                  <ReceiptCard key={r.id} receipt={r} currency={currencySymbol(r.currency)} onDelete={deleteReceipt} />
                ))}
                {receipts.length > 0 && (
                  <button style={styles.dangerBtn} onClick={clearAll}>
                    Clear all receipts
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {activeView === "compare" && (
          <div style={styles.compareSection}>
            {receipts.length < 2 ? (
              <div style={styles.empty}>
                <p style={styles.emptyText}>Need at least 2 receipts to compare</p>
                <p style={styles.emptySubtext}>
                  You have {receipts.length}. Scan {2 - receipts.length} more to start spotting price changes.
                </p>
                <button style={styles.primaryBtn} onClick={() => setActiveView("upload")}>
                  Scan a receipt
                </button>
              </div>
            ) : comparisons.length === 0 ? (
              <div style={styles.empty}>
                <p style={styles.emptyText}>No matching items found between receipts</p>
                <p style={styles.emptySubtext}>
                  Try scanning two receipts from the same supplier to see price comparisons.
                </p>
              </div>
            ) : (
              <>
                {!selectedComparison ? (
                  <div>
                    <p style={styles.sectionTitle}>Price comparisons</p>
                    {comparisons.map((c, i) => {
                      const ups = c.changes.filter((ch) => ch.direction === "up");
                      const downs = c.changes.filter((ch) => ch.direction === "down");
                      const totalImpact = c.changes.reduce((sum, ch) => sum + ch.diff, 0);
                      const curr = currencySymbol(c.newer.currency);
                      return (
                        <button
                          key={i}
                          style={styles.comparisonCard}
                          onClick={() => setSelectedComparison(c)}
                        >
                          <div style={styles.compCardHeader}>
                            <span style={styles.compCardSupplier}>{c.newer.supplier}</span>
                            <span
                              style={{
                                ...styles.compCardImpact,
                                color: totalImpact > 0 ? "#c44" : "#2a7d2a",
                              }}
                            >
                              {totalImpact > 0 ? "\u2191" : "\u2193"} {curr}
                              {Math.abs(totalImpact).toFixed(2)} net
                            </span>
                          </div>
                          <div style={styles.compCardMeta}>
                            <span>
                              {new Date(c.older.uploadedAt).toLocaleDateString("en-GB")} {"\u2192"}{" "}
                              {new Date(c.newer.uploadedAt).toLocaleDateString("en-GB")}
                            </span>
                          </div>
                          <div style={styles.compCardStats}>
                            {ups.length > 0 && <span style={styles.statUp}>{"\u25b2"} {ups.length} up</span>}
                            {downs.length > 0 && <span style={styles.statDown}>{"\u25bc"} {downs.length} down</span>}
                            <span style={styles.statTotal}>{c.changes.length} items changed</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <ComparisonDetail
                    comparison={selectedComparison}
                    currency={currencySymbol(selectedComparison.newer.currency)}
                    onBack={() => setSelectedComparison(null)}
                  />
                )}
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function Step({ n, text }) {
  return (
    <div style={styles.step}>
      <span style={styles.stepN}>{n}</span>
      <span style={styles.stepText}>{text}</span>
    </div>
  );
}

function ReceiptCard({ receipt, currency, onDelete }) {
  const [expanded, setExpanded] = useState(false);
  const items = receipt.data.items.filter((i) => !i.is_discount);
  const discounts = receipt.data.items.filter((i) => i.is_discount);

  return (
    <div style={styles.receiptCard}>
      <button style={styles.receiptCardHeader} onClick={() => setExpanded(!expanded)}>
        <div>
          <p style={styles.receiptSupplier}>{receipt.supplier}</p>
          <p style={styles.receiptDate}>{new Date(receipt.uploadedAt).toLocaleDateString("en-GB")} {"\u00b7"} {items.length} items</p>
        </div>
        <div style={styles.receiptRight}>
          <p style={styles.receiptTotal}>
            {currency}
            {receipt.total?.toFixed(2)}
          </p>
          <span style={styles.chevron}>{expanded ? "\u25b2" : "\u25bc"}</span>
        </div>
      </button>
      {expanded && (
        <div style={styles.receiptBody}>
          <div style={styles.itemsTable}>
            <div style={styles.tableHeader}>
              <span style={{ flex: 2 }}>Item</span>
              <span style={{ flex: 1, textAlign: "right" }}>Price</span>
            </div>
            {items.map((item, i) => {
              const disc = discounts.find((d) => d.discount_for === item.name);
              return (
                <div key={i} style={styles.tableRow}>
                  <div style={{ flex: 2 }}>
                    <span style={styles.itemName}>{item.name}</span>
                    {item.raw_name !== item.name && (
                      <span style={styles.itemRaw}>{item.raw_name}</span>
                    )}
                  </div>
                  <div style={{ flex: 1, textAlign: "right" }}>
                    <span style={styles.itemPrice}>
                      {currency}
                      {item.total_price.toFixed(2)}
                    </span>
                    {disc && (
                      <span style={styles.itemDiscount}>
                        -{currency}
                        {Math.abs(disc.total_price).toFixed(2)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <button style={styles.deleteBtn} onClick={() => onDelete(receipt.id)}>
            Delete receipt
          </button>
        </div>
      )}
    </div>
  );
}

function ComparisonDetail({ comparison, currency, onBack }) {
  const { older, newer, changes } = comparison;
  const ups = changes.filter((c) => c.direction === "up");
  const downs = changes.filter((c) => c.direction === "down");
  const totalUp = ups.reduce((s, c) => s + c.diff, 0);
  const totalDown = downs.reduce((s, c) => s + Math.abs(c.diff), 0);

  return (
    <div>
      <button style={styles.backBtn} onClick={onBack}>
        {"\u2190"} Back to comparisons
      </button>
      <div style={styles.compDetailHeader}>
        <p style={styles.compDetailSupplier}>{newer.supplier}</p>
        <p style={styles.compDetailDates}>
          {new Date(older.uploadedAt).toLocaleDateString("en-GB")} {"\u2192"}{" "}
          {new Date(newer.uploadedAt).toLocaleDateString("en-GB")}
        </p>
      </div>

      <div style={styles.summaryCards}>
        {ups.length > 0 && (
          <div style={styles.summaryUp}>
            <p style={styles.summaryLabel}>Price increases</p>
            <p style={styles.summaryValue}>
              {currency}
              {totalUp.toFixed(2)}
            </p>
            <p style={styles.summaryCount}>across {ups.length} items</p>
          </div>
        )}
        {downs.length > 0 && (
          <div style={styles.summaryDown}>
            <p style={styles.summaryLabel}>Price drops</p>
            <p style={styles.summaryValue}>
              {currency}
              {totalDown.toFixed(2)}
            </p>
            <p style={styles.summaryCount}>across {downs.length} items</p>
          </div>
        )}
      </div>

      <div style={styles.changesList}>
        {changes.map((c, i) => (
          <div
            key={i}
            style={{
              ...styles.changeRow,
              borderLeft: `3px solid ${c.direction === "up" ? "#c44" : "#2a7d2a"}`,
            }}
          >
            <div style={styles.changeInfo}>
              <p style={styles.changeName}>{c.name}</p>
              <p style={styles.changePrices}>
                {currency}
                {c.oldPrice.toFixed(2)} {"\u2192"} {currency}
                {c.newPrice.toFixed(2)}
              </p>
            </div>
            <div style={styles.changeRight}>
              <p
                style={{
                  ...styles.changeDiff,
                  color: c.direction === "up" ? "#c44" : "#2a7d2a",
                }}
              >
                {c.direction === "up" ? "+" : "-"}
                {currency}
                {Math.abs(c.diff).toFixed(2)}
              </p>
              <p
                style={{
                  ...styles.changePct,
                  color: c.direction === "up" ? "#c44" : "#2a7d2a",
                }}
              >
                {c.direction === "up" ? "\u2191" : "\u2193"} {Math.abs(c.pctChange).toFixed(1)}%
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const styles = {
  container: {
    fontFamily: "'DM Sans', system-ui, -apple-system, sans-serif",
    maxWidth: 480,
    margin: "0 auto",
    minHeight: "100vh",
    background: "#FFFBF5",
    color: "#2C2416",
  },
  header: {
    padding: "24px 20px 16px",
    borderBottom: "1px solid #EDE6D9",
  },
  logoRow: {
    display: "flex",
    alignItems: "center",
    gap: 10,
  },
  logo: {
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  logoIcon: {
    fontSize: 22,
    color: "#B8860B",
  },
  logoText: {
    fontSize: 22,
    fontWeight: 700,
    color: "#2C2416",
    letterSpacing: "-0.5px",
  },
  badge: {
    fontSize: 10,
    fontWeight: 600,
    color: "#B8860B",
    background: "#FFF3D6",
    padding: "2px 8px",
    borderRadius: 20,
    textTransform: "uppercase",
    letterSpacing: "0.5px",
  },
  tagline: {
    fontSize: 13,
    color: "#8B7D6B",
    marginTop: 4,
  },
  nav: {
    display: "flex",
    gap: 0,
    borderBottom: "1px solid #EDE6D9",
    padding: "0 20px",
  },
  navBtn: {
    flex: 1,
    padding: "12px 8px",
    fontSize: 13,
    fontWeight: 500,
    color: "#8B7D6B",
    background: "none",
    border: "none",
    borderBottom: "2px solid transparent",
    cursor: "pointer",
    fontFamily: "inherit",
    transition: "all 0.15s",
  },
  navBtnActive: {
    color: "#2C2416",
    borderBottomColor: "#B8860B",
    fontWeight: 600,
  },
  main: {
    padding: "20px",
  },
  uploadSection: {},
  uploadBox: {
    background: "white",
    border: "2px dashed #DDD5C8",
    borderRadius: 12,
    padding: "40px 24px",
    textAlign: "center",
  },
  uploadIcon: {
    fontSize: 40,
    marginBottom: 12,
  },
  uploadTitle: {
    fontSize: 18,
    fontWeight: 600,
    marginBottom: 6,
  },
  uploadSubtitle: {
    fontSize: 13,
    color: "#8B7D6B",
    marginBottom: 20,
  },
  uploadButtons: {
    display: "flex",
    gap: 10,
    justifyContent: "center",
  },
  primaryBtn: {
    padding: "10px 20px",
    fontSize: 14,
    fontWeight: 600,
    color: "white",
    background: "#B8860B",
    border: "none",
    borderRadius: 8,
    cursor: "pointer",
    fontFamily: "inherit",
  },
  secondaryBtn: {
    padding: "10px 20px",
    fontSize: 14,
    fontWeight: 600,
    color: "#2C2416",
    background: "#F5EFE5",
    border: "none",
    borderRadius: 8,
    cursor: "pointer",
    fontFamily: "inherit",
  },
  parsingState: {
    background: "white",
    borderRadius: 12,
    padding: "60px 24px",
    textAlign: "center",
    border: "1px solid #EDE6D9",
  },
  spinner: {
    width: 32,
    height: 32,
    border: "3px solid #EDE6D9",
    borderTopColor: "#B8860B",
    borderRadius: "50%",
    margin: "0 auto 16px",
    animation: "spin 0.8s linear infinite",
  },
  parsingText: {
    fontSize: 16,
    fontWeight: 600,
    marginBottom: 4,
  },
  parsingSubtext: {
    fontSize: 13,
    color: "#8B7D6B",
  },
  hint: {
    marginTop: 20,
    background: "white",
    borderRadius: 12,
    padding: "20px",
    border: "1px solid #EDE6D9",
  },
  hintSuccess: {
    marginTop: 20,
    background: "#F0F8F0",
    borderRadius: 12,
    padding: "20px",
    border: "1px solid #C8E6C8",
  },
  hintTitle: {
    fontSize: 14,
    fontWeight: 600,
    marginBottom: 12,
  },
  hintText: {
    fontSize: 13,
    color: "#5A5A5A",
    lineHeight: 1.5,
  },
  steps: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
  },
  step: {
    display: "flex",
    alignItems: "center",
    gap: 12,
  },
  stepN: {
    width: 26,
    height: 26,
    borderRadius: "50%",
    background: "#FFF3D6",
    color: "#B8860B",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 13,
    fontWeight: 700,
    flexShrink: 0,
  },
  stepText: {
    fontSize: 13,
    color: "#5A5A5A",
  },
  error: {
    marginTop: 16,
    padding: "12px 16px",
    background: "#FFF0F0",
    border: "1px solid #FFD0D0",
    borderRadius: 8,
    fontSize: 13,
    color: "#C44",
  },
  linkBtn: {
    background: "none",
    border: "none",
    color: "#B8860B",
    fontSize: 13,
    cursor: "pointer",
    fontFamily: "inherit",
    textDecoration: "underline",
    padding: 0,
    marginTop: 6,
  },
  receiptsList: {
    display: "flex",
    flexDirection: "column",
    gap: 12,
  },
  empty: {
    textAlign: "center",
    padding: "40px 20px",
  },
  emptyText: {
    fontSize: 16,
    fontWeight: 600,
    marginBottom: 8,
  },
  emptySubtext: {
    fontSize: 13,
    color: "#8B7D6B",
    marginBottom: 20,
  },
  receiptCard: {
    background: "white",
    borderRadius: 10,
    border: "1px solid #EDE6D9",
    overflow: "hidden",
  },
  receiptCardHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "14px 16px",
    width: "100%",
    background: "none",
    border: "none",
    cursor: "pointer",
    fontFamily: "inherit",
    textAlign: "left",
  },
  receiptSupplier: {
    fontSize: 15,
    fontWeight: 600,
    color: "#2C2416",
  },
  receiptDate: {
    fontSize: 12,
    color: "#8B7D6B",
    marginTop: 2,
  },
  receiptRight: {
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  receiptTotal: {
    fontSize: 16,
    fontWeight: 700,
    color: "#2C2416",
  },
  chevron: {
    fontSize: 10,
    color: "#8B7D6B",
  },
  receiptBody: {
    padding: "0 16px 14px",
    borderTop: "1px solid #EDE6D9",
  },
  itemsTable: {
    marginTop: 10,
  },
  tableHeader: {
    display: "flex",
    padding: "6px 0",
    fontSize: 11,
    fontWeight: 600,
    color: "#8B7D6B",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    borderBottom: "1px solid #F0EBE3",
  },
  tableRow: {
    display: "flex",
    padding: "8px 0",
    borderBottom: "1px solid #F8F5F0",
  },
  itemName: {
    fontSize: 13,
    fontWeight: 500,
    display: "block",
  },
  itemRaw: {
    fontSize: 11,
    color: "#A09888",
    display: "block",
    marginTop: 1,
  },
  itemPrice: {
    fontSize: 13,
    fontWeight: 600,
    display: "block",
  },
  itemDiscount: {
    fontSize: 11,
    color: "#2a7d2a",
    display: "block",
    marginTop: 1,
  },
  deleteBtn: {
    marginTop: 12,
    padding: "6px 12px",
    fontSize: 12,
    color: "#C44",
    background: "none",
    border: "1px solid #FFD0D0",
    borderRadius: 6,
    cursor: "pointer",
    fontFamily: "inherit",
  },
  dangerBtn: {
    width: "100%",
    padding: "10px",
    fontSize: 13,
    color: "#C44",
    background: "#FFF8F8",
    border: "1px solid #FFD0D0",
    borderRadius: 8,
    cursor: "pointer",
    fontFamily: "inherit",
    marginTop: 4,
  },
  compareSection: {},
  sectionTitle: {
    fontSize: 16,
    fontWeight: 600,
    marginBottom: 14,
  },
  comparisonCard: {
    display: "block",
    width: "100%",
    background: "white",
    borderRadius: 10,
    border: "1px solid #EDE6D9",
    padding: "14px 16px",
    marginBottom: 10,
    cursor: "pointer",
    fontFamily: "inherit",
    textAlign: "left",
    transition: "border-color 0.15s",
  },
  compCardHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4,
  },
  compCardSupplier: {
    fontSize: 15,
    fontWeight: 600,
  },
  compCardImpact: {
    fontSize: 14,
    fontWeight: 700,
  },
  compCardMeta: {
    fontSize: 12,
    color: "#8B7D6B",
    marginBottom: 8,
  },
  compCardStats: {
    display: "flex",
    gap: 10,
    fontSize: 12,
  },
  statUp: {
    color: "#c44",
    fontWeight: 600,
  },
  statDown: {
    color: "#2a7d2a",
    fontWeight: 600,
  },
  statTotal: {
    color: "#8B7D6B",
  },
  backBtn: {
    padding: "6px 0",
    fontSize: 13,
    color: "#B8860B",
    background: "none",
    border: "none",
    cursor: "pointer",
    fontFamily: "inherit",
    marginBottom: 12,
  },
  compDetailHeader: {
    marginBottom: 16,
  },
  compDetailSupplier: {
    fontSize: 20,
    fontWeight: 700,
  },
  compDetailDates: {
    fontSize: 13,
    color: "#8B7D6B",
    marginTop: 2,
  },
  summaryCards: {
    display: "flex",
    gap: 10,
    marginBottom: 20,
  },
  summaryUp: {
    flex: 1,
    background: "#FFF5F5",
    border: "1px solid #FFD0D0",
    borderRadius: 10,
    padding: "14px",
  },
  summaryDown: {
    flex: 1,
    background: "#F0F8F0",
    border: "1px solid #C8E6C8",
    borderRadius: 10,
    padding: "14px",
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: 600,
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    color: "#8B7D6B",
    marginBottom: 4,
  },
  summaryValue: {
    fontSize: 22,
    fontWeight: 700,
  },
  summaryCount: {
    fontSize: 12,
    color: "#8B7D6B",
    marginTop: 2,
  },
  changesList: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  changeRow: {
    background: "white",
    borderRadius: 8,
    padding: "12px 14px",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    border: "1px solid #EDE6D9",
  },
  changeInfo: {},
  changeName: {
    fontSize: 14,
    fontWeight: 600,
    marginBottom: 2,
  },
  changePrices: {
    fontSize: 12,
    color: "#8B7D6B",
  },
  changeRight: {
    textAlign: "right",
  },
  changeDiff: {
    fontSize: 15,
    fontWeight: 700,
    marginBottom: 1,
  },
  changePct: {
    fontSize: 12,
    fontWeight: 600,
  },
};
