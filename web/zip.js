// Ajoute un fichier à un zip dans le navigateur : les secrets ne passent ainsi jamais par le serveur.

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

const crc32 = (octets) => (octets.reduce((c, o) => CRC[(c ^ o) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

// Champs « petit-boutistes » : [taille en octets, valeur].
function champs(...valeurs) {
  const vue = new DataView(new ArrayBuffer(valeurs.reduce((n, [taille]) => n + taille, 0)));
  let position = 0;
  for (const [taille, valeur] of valeurs) {
    if (taille === 2) vue.setUint16(position, valeur, true);
    else vue.setUint32(position, valeur, true);
    position += taille;
  }
  return new Uint8Array(vue.buffer);
}

// Zip sans commentaire, comme ceux du générateur. Le fichier ajouté n'est lisible que par son propriétaire.
export async function ajouterAuZip(blob, chemin, texte) {
  const zip = new Uint8Array(await blob.arrayBuffer());
  const fin = new DataView(zip.buffer, zip.length - 22);
  const nombre = fin.getUint16(10, true);
  const taille = fin.getUint32(12, true);
  const debut = fin.getUint32(16, true);
  const nom = new TextEncoder().encode(chemin);
  const contenu = new TextEncoder().encode(texte);
  const d = new Date();
  const commun = [[2, 20], [2, 0x800], [2, 0],
    [2, (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)],
    [2, ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()],
    [4, crc32(contenu)], [4, contenu.length], [4, contenu.length], [2, nom.length], [2, 0]];
  const local = champs([4, 0x04034b50], ...commun);
  const central = champs([4, 0x02014b50], [2, 0x0314], ...commun,
    [2, 0], [2, 0], [2, 0], [4, (0o100600 << 16) >>> 0], [4, debut]);
  const ajout = local.length + nom.length + contenu.length;
  return new Blob([
    zip.subarray(0, debut), local, nom, contenu,
    zip.subarray(debut, debut + taille), central, nom,
    champs([4, 0x06054b50], [2, 0], [2, 0], [2, nombre + 1], [2, nombre + 1],
      [4, taille + central.length + nom.length], [4, debut + ajout], [2, 0]),
  ], { type: 'application/zip' });
}
