// Private staging only. Never delete prior recovery versions on a source deletion.
export default {
  async scheduled(event, env) {
    const manifest = [];
    let cursor;
    do {
      const page = await env.FILES.list({ cursor, limit: 100 });
      for (const item of page.objects) {
        if (manifest.length >= 300) throw Error("Staging capacity exceeded, split the job before continuing");
        const key = "versions/" + item.version + "/" + item.key;
        let copy = await env.RECOVERY.head(key);
        if (!copy) {
          const source = await env.FILES.get(item.key, {onlyIf:{etagMatches:item.etag}});
          if (!source?.body || source.version !== item.version) throw Error("Object changed during backup");
          copy = await env.RECOVERY.put(key, source.body, {
            httpMetadata: source.httpMetadata,
            customMetadata: source.customMetadata,
            onlyIf: {etagDoesNotMatch: "*"}
          });
        }
        if (!copy || copy.size !== item.size) throw Error("Recovery size mismatch");
        manifest.push({key:item.key, version:item.version, etag:item.etag, size:item.size, backup:key});
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    const at = new Date(event.scheduledTime).toISOString();
    await env.RECOVERY.put("manifests/" + at + ".json", JSON.stringify({at, objects:manifest}));
    console.log("Staging object snapshot complete", at, manifest.length);
  }
};

