/** Converts an owned chunk iterator to a cancellable, demand-driven stream. */
export const streamFromChunks = <T>(chunks: AsyncGenerator<T>): ReadableStream<T> => {
    return new ReadableStream<T>({
        async pull(controller) {
            try {
                const next = await chunks.next();
                if (next.done) controller.close();
                else controller.enqueue(next.value);
            } catch (error) { controller.error(error); }
        },
        async cancel() { await chunks.return(undefined); },
    });
};
