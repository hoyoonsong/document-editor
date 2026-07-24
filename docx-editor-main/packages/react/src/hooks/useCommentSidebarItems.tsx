import { useMemo } from 'react';
import type { Comment } from '@eigenpal/docx-core/types/content';
import type { ReactSidebarItem } from '../plugin-api/types';
import type { TrackedChangeEntry } from '../components/sidebar/cardUtils';
import { CommentCard } from '../components/sidebar/CommentCard';
import { TrackedChangeCard } from '../components/sidebar/TrackedChangeCard';
import { AddCommentCard } from '../components/sidebar/AddCommentCard';

export interface CommentCallbacks {
  onCommentReply?: (commentId: number, text: string) => void;
  onCommentResolve?: (commentId: number) => void;
  onCommentUnresolve?: (commentId: number) => void;
  onCommentDelete?: (commentId: number) => void;
  onAddComment?: (text: string) => void;
  onCancelAddComment?: () => void;
  onAcceptChange?: (from: number, to: number) => void;
  onRejectChange?: (from: number, to: number) => void;
  onTrackedChangeReply?: (revisionId: number, text: string) => void;
}

export interface UseCommentSidebarItemsProps {
  comments: Comment[];
  trackedChanges: TrackedChangeEntry[];
  callbacks: CommentCallbacks;
  /** @deprecated Resolved comments are always listed in the sidebar. */
  showResolved?: boolean;
  isAddingComment?: boolean;
  addCommentYPosition?: number | null;
  /** Editors/owners may accept or reject others' suggestions. */
  canReviewTrackedChanges?: boolean;
  /** Current user display name — used to block self-approval of suggestions. */
  reviewAuthorName?: string;
  /**
   * First PM position of each comment mark (`commentId → from`).
   * Required for DOM fallback when layout anchorPositions miss — without this,
   * cards used `anchorPos: 0` and stuck to the top of the sidebar.
   */
  commentPmPosById?: Map<number, number>;
}

export function useCommentSidebarItems({
  comments,
  trackedChanges,
  callbacks,
  showResolved: _showResolved = false,
  isAddingComment = false,
  addCommentYPosition = null,
  canReviewTrackedChanges = true,
  reviewAuthorName,
  commentPmPosById,
}: UseCommentSidebarItemsProps): ReactSidebarItem[] {
  // Top-level unresolved threads only (resolved cards are hidden).
  const visibleComments = useMemo(() => {
    const seen = new Set<number>();
    return comments.filter((c) => {
      if (c.parentId != null) return false;
      if (c.done) return false;
      if (seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    });
  }, [comments]);

  // Pre-group replies by parentId
  const repliesByParent = useMemo(() => {
    const map = new Map<number, Comment[]>();
    for (const c of comments) {
      if (c.parentId != null) {
        const arr = map.get(c.parentId);
        if (arr) arr.push(c);
        else map.set(c.parentId, [c]);
      }
    }
    return map;
  }, [comments]);

  return useMemo(() => {
    const items: ReactSidebarItem[] = [];

    // "Add comment" input (temporary item with pre-computed Y)
    if (isAddingComment && addCommentYPosition != null) {
      items.push({
        id: 'new-comment-input',
        anchorPos: 0,
        fixedY: addCommentYPosition,
        priority: -1000, // always first at its Y
        isTemporary: true,
        estimatedHeight: 120,
        render: (props) => (
          <AddCommentCard
            {...props}
            onSubmit={callbacks.onAddComment}
            onCancel={callbacks.onCancelAddComment}
          />
        ),
      });
    }

    // Comment cards — resolved render as icon when collapsed, full card when expanded
    visibleComments.forEach((comment, commentIdx) => {
      const replies = repliesByParent.get(comment.id) ?? [];
      const pmFrom = commentPmPosById?.get(comment.id);
      items.push({
        id: `comment-${comment.id}-${commentIdx}`,
        // Real PM pos (like tracked changes). Never hardcode 0 — that pins the
        // card to the first character when layout anchors briefly miss.
        anchorPos: pmFrom != null && pmFrom > 0 ? pmFrom : -1,
        anchorKey: `comment-${comment.id}`,
        priority: 0,
        estimatedHeight: comment.done ? 72 : 80,
        render: (props) => (
          <CommentCard
            {...props}
            comment={comment}
            replies={replies}
            onReply={callbacks.onCommentReply}
            onResolve={callbacks.onCommentResolve}
            onUnresolve={callbacks.onCommentUnresolve}
            onDelete={callbacks.onCommentDelete}
          />
        ),
      });
    });

    // Tracked change cards
    const normAuthor = (name?: string) => name?.trim().toLowerCase() ?? '';
    const selfAuthor = normAuthor(reviewAuthorName);

    trackedChanges.forEach((change, idx) => {
      const replies = repliesByParent.get(change.revisionId) ?? [];
      const isOwnChange =
        selfAuthor.length > 0 && normAuthor(change.author) === selfAuthor;
      const allowReview = canReviewTrackedChanges && !isOwnChange;
      items.push({
        id: `tc-${change.revisionId}-${idx}`,
        anchorPos: change.from,
        anchorKey: `revision-${change.revisionId}`,
        priority: 1,
        estimatedHeight: 80,
        render: (props) => (
          <TrackedChangeCard
            {...props}
            change={change}
            replies={replies}
            canReview={allowReview}
            onAccept={allowReview ? callbacks.onAcceptChange : undefined}
            onReject={allowReview ? callbacks.onRejectChange : undefined}
            onReply={callbacks.onTrackedChangeReply}
          />
        ),
      });
    });

    return items;
  }, [
    visibleComments,
    trackedChanges,
    repliesByParent,
    callbacks,
    isAddingComment,
    addCommentYPosition,
    canReviewTrackedChanges,
    reviewAuthorName,
    commentPmPosById,
  ]);
}
