import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { useState } from 'react'
import type { Editor } from '@tiptap/core'
import { useEditorState } from '@tiptap/react'
import { NodeSelection } from '@tiptap/pm/state'
import {
  toggleContiguousBulletList,
  toggleContiguousOrderedList,
} from '../extensions/listToolbarCommands'
import { TableGridPicker } from './TableGridPicker'
import { ColorPickerModal, type ColorModalMode } from './ColorPickerModal'
import {
  IcAlignCenter,
  IcAlignJustify,
  IcAlignLeft,
  IcAlignRight,
  IcChecklist,
  IcChevronDown,
  IcCommentAdd,
  IcExpandLess,
  IcHighlightPen,
  IcImage,
  IcIndentDecrease,
  IcIndentIncrease,
  IcLink,
  IcListBullet,
  IcListNumber,
  IcPencil,
  IcPrint,
  IcRedo,
  IcSearch,
  IcUndo,
} from './DocsIcons'

type Props = {
  editor: Editor | null
  onInsertImage: () => void
  /** When an image is selected, same as insert (replace stub). */
  onReplaceImage?: () => void
  onInsertLink: () => void
  onAddComment: () => void
}

const FONTS = ['Arial', 'Times New Roman', 'Georgia', 'Verdana', 'Courier New']

function TbIcon({
  title,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <button type="button" className={`docs-tb-ic ${className}`.trim()} title={title} {...rest}>
      {children}
    </button>
  )
}

export function FormatToolbar({ editor, onInsertImage, onReplaceImage, onInsertLink, onAddComment }: Props) {
  const [colorOpen, setColorOpen] = useState(false)
  const [colorMode, setColorMode] = useState<ColorModalMode>('text')

  const textStyle = useEditorState({
    editor,
    selector: (ctx) =>
      (ctx.editor?.getAttributes('textStyle') ?? {}) as {
        color?: string | null
        fontSize?: string | null
        fontFamily?: string | null
      },
  })

  const highlightAttr = useEditorState({
    editor,
    selector: (ctx) => ctx.editor?.getAttributes('highlight') as { color?: string } | undefined,
  })

  const imageSelected = useEditorState({
    editor,
    selector: (ctx) => {
      const ed = ctx.editor
      if (!ed) return false
      const s = ed.state.selection
      return s instanceof NodeSelection && s.node.type.name === 'image'
    },
  })

  if (!editor) return null

  const chain = () => editor.chain().focus()

  const fontSizeStr = textStyle?.fontSize || '11pt'
  const fontSizeNum = parseInt(String(fontSizeStr).replace(/[^\d]/g, ''), 10) || 11

  const setSize = (n: number) => {
    const clamped = Math.min(96, Math.max(8, n))
    chain().setFontSize(`${clamped}pt`).run()
  }

  const currentStyleValue = editor.isActive('heading', { level: 1 })
    ? 'h1'
    : editor.isActive('heading', { level: 2 })
      ? 'h2'
      : editor.isActive('heading', { level: 3 })
        ? 'h3'
        : 'normal'

  const textColorHex =
    textStyle?.color && textStyle.color.startsWith('#') ? textStyle.color : '#000000'

  const highlightHex =
    highlightAttr?.color?.startsWith('#') ? highlightAttr.color : '#fff475'

  const highlightModalHex =
    editor.isActive('highlight') && highlightAttr?.color?.startsWith('#')
      ? highlightAttr.color!
      : '#ffffff'

  const openColors = (mode: ColorModalMode) => {
    setColorMode(mode)
    setColorOpen(true)
  }

  return (
    <>
      <div className="docs-toolbar" role="toolbar" aria-label="Formatting">
        <div className="docs-toolbar__scroll">
          <span className="docs-toolbar__group">
            <TbIcon title="Menus (Ctrl+/)" disabled className="docs-tb-ic--ghost">
              <IcSearch />
            </TbIcon>
            <TbIcon title="Undo (⌘Z)" onClick={() => chain().undo().run()} disabled={!editor.can().undo()}>
              <IcUndo />
            </TbIcon>
            <TbIcon title="Redo (⌘⇧Z)" onClick={() => chain().redo().run()} disabled={!editor.can().redo()}>
              <IcRedo />
            </TbIcon>
            <TbIcon title="Print (⌘P)" onClick={() => window.print()}>
              <IcPrint />
            </TbIcon>
          </span>
          <span className="docs-toolbar__sep" aria-hidden />
          <span className="docs-toolbar__group docs-toolbar__zoom">
            <label className="docs-toolbar__zoom-label">
              <span className="docs-sr-only">Zoom</span>
              <select className="docs-toolbar__select docs-toolbar__select--zoom" defaultValue="100" disabled title="Zoom">
                <option value="100">100%</option>
                <option value="125">125%</option>
              </select>
            </label>
          </span>
          <span className="docs-toolbar__sep" aria-hidden />
          <span className="docs-toolbar__group">
            <select
              className="docs-toolbar__select docs-toolbar__select--wide docs-toolbar__select--style"
              value={currentStyleValue}
              title="Styles"
              onChange={(e) => {
                const v = e.target.value
                const c = chain()
                if (v === 'normal') {
                  c.setParagraph().run()
                  return
                }
                const level = v === 'h1' ? 1 : v === 'h2' ? 2 : 3
                c.setHeading({ level }).run()
              }}
            >
              <option value="normal">Normal text</option>
              <option value="h1">Title</option>
              <option value="h2">Subtitle</option>
              <option value="h3">Heading 3</option>
            </select>
            <select
              className="docs-toolbar__select docs-toolbar__select--wide docs-toolbar__select--font"
              value={textStyle?.fontFamily ?? 'Arial'}
              title="Font"
              onChange={(e) => chain().setFontFamily(e.target.value).run()}
            >
              {FONTS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <span className="docs-toolbar__fontsize">
              <button type="button" onClick={() => setSize(fontSizeNum - 1)} title="Decrease font size">
                −
              </button>
              <span className="docs-toolbar__fs-num" title="Font size">
                {fontSizeNum}
              </span>
              <button type="button" onClick={() => setSize(fontSizeNum + 1)} title="Increase font size">
                +
              </button>
            </span>
          </span>
          <span className="docs-toolbar__sep" aria-hidden />
          <span className="docs-toolbar__group">
            <button
              type="button"
              className={`docs-tb-biu${editor.isActive('bold') ? ' is-active' : ''}`}
              onClick={() => chain().toggleBold().run()}
              title="Bold (⌘B)"
            >
              <strong>B</strong>
            </button>
            <button
              type="button"
              className={`docs-tb-biu${editor.isActive('italic') ? ' is-active' : ''}`}
              onClick={() => chain().toggleItalic().run()}
              title="Italic (⌘I)"
            >
              <em>I</em>
            </button>
            <button
              type="button"
              className={`docs-tb-biu docs-tb-biu--u${editor.isActive('underline') ? ' is-active' : ''}`}
              onClick={() => chain().toggleUnderline().run()}
              title="Underline (⌘U)"
            >
              <span className="docs-tb-biu__u">U</span>
            </button>
            <button
              type="button"
              className="docs-tb-color-btn"
              title="Text color"
              onClick={() => openColors('text')}
            >
              <span className="docs-tb-color-btn__a">A</span>
              <span
                className="docs-tb-color-btn__bar"
                style={{ background: textColorHex }}
              />
            </button>
            <button
              type="button"
              className={`docs-tb-hilite-btn${editor.isActive('highlight') ? ' is-active' : ''}`}
              title="Highlight color"
              onClick={() => openColors('highlight')}
            >
              <IcHighlightPen />
              <span
                className="docs-tb-hilite-btn__bar"
                style={{
                  background: editor.isActive('highlight') ? highlightHex : 'transparent',
                  border: editor.isActive('highlight') ? 'none' : '1px solid #dadce0',
                }}
              />
            </button>
          </span>
          <span className="docs-toolbar__sep" aria-hidden />
          <span className="docs-toolbar__group">
            <TbIcon title="Insert link (⌘K)" onClick={onInsertLink}>
              <IcLink />
            </TbIcon>
            <TbIcon title="Add comment (⌘⌥M)" onClick={onAddComment}>
              <IcCommentAdd />
            </TbIcon>
            <TbIcon title="Insert image" onClick={onInsertImage}>
              <IcImage />
            </TbIcon>
            <TableGridPicker
              onInsert={(rows, cols) =>
                editor.chain().focus().insertTable({ rows, cols, withHeaderRow: false }).run()
              }
            />
          </span>
          <span className="docs-toolbar__sep" aria-hidden />
          <span className="docs-toolbar__group">
            <TbIcon
              title="Align left"
              className={editor.isActive({ textAlign: 'left' }) ? 'is-active' : ''}
              onClick={() => chain().setTextAlign('left').run()}
            >
              <IcAlignLeft />
            </TbIcon>
            <TbIcon
              title="Align center"
              className={editor.isActive({ textAlign: 'center' }) ? 'is-active' : ''}
              onClick={() => chain().setTextAlign('center').run()}
            >
              <IcAlignCenter />
            </TbIcon>
            <TbIcon
              title="Align right"
              className={editor.isActive({ textAlign: 'right' }) ? 'is-active' : ''}
              onClick={() => chain().setTextAlign('right').run()}
            >
              <IcAlignRight />
            </TbIcon>
            <TbIcon
              title="Justify"
              className={editor.isActive({ textAlign: 'justify' }) ? 'is-active' : ''}
              onClick={() => chain().setTextAlign('justify').run()}
            >
              <IcAlignJustify />
            </TbIcon>
          </span>
          <span className="docs-toolbar__sep" aria-hidden />
          <span className="docs-toolbar__group">
            <TbIcon title="Checklist" disabled className="docs-tb-ic--ghost">
              <IcChecklist />
            </TbIcon>
            <span className="docs-tb-split">
              <TbIcon
                title="Bulleted list (⌘⇧8)"
                className={editor.isActive('bulletList') ? 'is-active' : ''}
                onClick={() => toggleContiguousBulletList(editor)}
              >
                <IcListBullet />
              </TbIcon>
              <button type="button" className="docs-tb-split__caret" title="List options" disabled aria-hidden>
                <IcChevronDown />
              </button>
            </span>
            <span className="docs-tb-split">
              <TbIcon
                title="Numbered list (⌘⇧7)"
                className={editor.isActive('orderedList') ? 'is-active' : ''}
                onClick={() => toggleContiguousOrderedList(editor)}
              >
                <IcListNumber />
              </TbIcon>
              <button type="button" className="docs-tb-split__caret" title="Numbered list options" disabled aria-hidden>
                <IcChevronDown />
              </button>
            </span>
            <TbIcon title="Decrease indent" onClick={() => chain().liftListItem('listItem').run()}>
              <IcIndentDecrease />
            </TbIcon>
            <TbIcon title="Increase indent" onClick={() => chain().sinkListItem('listItem').run()}>
              <IcIndentIncrease />
            </TbIcon>
          </span>
          {imageSelected ? (
            <>
              <span className="docs-toolbar__sep" aria-hidden />
              <span className="docs-toolbar__group docs-toolbar__image-ctx">
                <button
                  type="button"
                  className="docs-tb-text-btn"
                  onClick={() => window.alert('Image options — coming soon.')}
                >
                  Image options
                </button>
                <button
                  type="button"
                  className="docs-tb-text-btn"
                  onClick={() => (onReplaceImage ?? onInsertImage)()}
                >
                  Replace image
                </button>
              </span>
            </>
          ) : null}
          <span className="docs-toolbar__sep" aria-hidden />
          <span className="docs-toolbar__group docs-toolbar__mode">
            <span className="docs-toolbar__mode-inner">
              <span className="docs-toolbar__mode-pencil" aria-hidden>
                <IcPencil />
              </span>
              <select className="docs-toolbar__select docs-toolbar__select--plain" disabled title="Mode">
                <option>Editing</option>
              </select>
            </span>
            <TbIcon title="Collapse toolbar" disabled className="docs-tb-ic--ghost">
              <IcExpandLess />
            </TbIcon>
          </span>
        </div>
      </div>

      <ColorPickerModal
        open={colorOpen}
        mode={colorMode}
        onSwitchMode={setColorMode}
        textColor={textColorHex}
        highlightColor={highlightModalHex}
        highlightActive={editor.isActive('highlight')}
        onApplyText={(hex) => chain().setColor(hex).run()}
        onApplyHighlight={(hex) => chain().setHighlight({ color: hex }).run()}
        onClearTextColor={() => chain().unsetColor().run()}
        onClearHighlight={() => chain().unsetHighlight().run()}
        onClose={() => setColorOpen(false)}
      />
    </>
  )
}
