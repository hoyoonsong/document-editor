import type { CSSProperties } from "react";
import type {
  DocumentCardPreviewModel,
  DocumentCardPreviewRun,
} from "../lib/documentCardPreview";

function runStyle(run: DocumentCardPreviewRun): CSSProperties {
  const decorations = [
    run.underline || run.link ? "underline" : null,
    run.strike ? "line-through" : null,
  ]
    .filter(Boolean)
    .join(" ");
  const headingBoost =
    run.fontSizePt && run.fontSizePt > 12
      ? Math.min(1.55, run.fontSizePt / 11)
      : undefined;
  return {
    fontWeight: run.bold ? 700 : undefined,
    fontStyle: run.italic ? "italic" : undefined,
    textDecoration: decorations || undefined,
    color: run.link ? "#1155cc" : run.color,
    backgroundColor: run.highlight,
    fontFamily: run.fontFamily,
    fontSize: headingBoost ? `${headingBoost}em` : undefined,
  };
}

export function DocumentCardPreview({
  preview,
  loading = false,
  trash = false,
}: {
  preview?: DocumentCardPreviewModel;
  loading?: boolean;
  trash?: boolean;
}) {
  const thumbClass = `lander-doc-card__thumb lander-doc-card__thumb--preview${
    trash ? " lander-doc-card__thumb--trash" : ""
  }`;

  if (loading && !preview) {
    return (
      <div className={thumbClass}>
        <div className="doc-card-preview doc-card-preview--loading" aria-hidden>
          <div className="doc-card-preview__page">
            <span className="doc-card-preview__skel doc-card-preview__skel--title" />
            <span className="doc-card-preview__skel" />
            <span className="doc-card-preview__skel" />
            <span className="doc-card-preview__skel doc-card-preview__skel--short" />
            <span className="doc-card-preview__skel" />
            <span className="doc-card-preview__skel doc-card-preview__skel--short" />
          </div>
        </div>
      </div>
    );
  }

  const blocks = preview?.blocks ?? [];
  const empty = !preview || preview.empty || blocks.length === 0;

  return (
    <div className={thumbClass}>
      <div className="doc-card-preview" aria-hidden>
        <div
          className={`doc-card-preview__page${empty ? " doc-card-preview__page--empty" : ""}`}
        >
          {empty
            ? null
            : blocks.map((block, index) => {
                if (block.type === "image") {
                  return block.src ? (
                    <img
                      key={`img-${index}`}
                      className="doc-card-preview__image"
                      src={block.src}
                      alt=""
                    />
                  ) : (
                    <div
                      key={`img-${index}`}
                      className="doc-card-preview__image doc-card-preview__image--placeholder"
                    />
                  );
                }
                if (block.type === "table") {
                  return (
                    <table key={`tbl-${index}`} className="doc-card-preview__table">
                      <tbody>
                        {block.rows.map((row, rowIndex) => (
                          <tr key={`r-${rowIndex}`}>
                            {row.map((cell, cellIndex) => (
                              <td key={`c-${cellIndex}`}>
                                {cell.map((run, runIndex) => (
                                  <span
                                    key={`t-${runIndex}`}
                                    style={runStyle(run)}
                                  >
                                    {run.text}
                                  </span>
                                ))}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );
                }

                const headingClass = block.headingLevel
                  ? ` doc-card-preview__p--h${Math.min(block.headingLevel, 3)}`
                  : "";
                return (
                  <p
                    key={`p-${index}`}
                    className={`doc-card-preview__p${headingClass}${
                      block.runs.length === 0 ? " doc-card-preview__p--empty" : ""
                    }`}
                    style={{
                      textAlign: block.alignment,
                      paddingLeft: block.listMarker
                        ? `${8 + (block.listLevel ?? 0) * 8}px`
                        : undefined,
                    }}
                  >
                    {block.listMarker ? (
                      <span className="doc-card-preview__marker">
                        {block.listMarker}
                      </span>
                    ) : null}
                    {block.runs.map((run, runIndex) => (
                      <span key={`run-${runIndex}`} style={runStyle(run)}>
                        {run.text}
                      </span>
                    ))}
                  </p>
                );
              })}
        </div>
      </div>
    </div>
  );
}
