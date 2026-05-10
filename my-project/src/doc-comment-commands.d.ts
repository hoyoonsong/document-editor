declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    docComment: {
      setDocCommentResolved: (id: string, resolved: boolean) => ReturnType
      updateDocCommentText: (id: string, text: string) => ReturnType
    }
  }
}

export {}
