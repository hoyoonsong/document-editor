declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    docComment: {
      setDocCommentResolved: (id: string, resolved: boolean) => ReturnType
      updateDocCommentText: (id: string, text: string) => ReturnType
      appendDocCommentReply: (
        id: string,
        reply: { id: string; text: string; author?: string; createdAt?: string | null },
      ) => ReturnType
      deleteDocCommentReply: (id: string, replyId: string) => ReturnType
    }
  }
}

export {}
