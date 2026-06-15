const express = require("express");
const multer = require("multer");
const QRCode = require("qrcode");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { google } = require("googleapis");

const app = express();
const PORT = process.env.PORT || 3000;

// Para Render usa BASE_URL desde Environment.
// Para prueba queda así:
const BASE_URL = process.env.BASE_URL || "https://ciproasig-certificados.onrender.com";

const ADMIN_USER = process.env.ADMIN_USER || "unapuno";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "123456";

// Google Drive
const GOOGLE_DRIVE_FOLDER_ID = process.env.GOOGLE_DRIVE_FOLDER_ID || "";
const GOOGLE_OAUTH_CLIENT_ID = process.env.GOOGLE_OAUTH_CLIENT_ID || "";
const GOOGLE_OAUTH_CLIENT_SECRET = process.env.GOOGLE_OAUTH_CLIENT_SECRET || "";
const GOOGLE_OAUTH_REFRESH_TOKEN = process.env.GOOGLE_OAUTH_REFRESH_TOKEN || "";
// Carpetas locales temporales
const dataDir = path.join(__dirname, "data");
const dataFile = path.join(dataDir, "certificados.json");
const tempDir = path.join(__dirname, "uploads", "temp");

fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(tempDir, { recursive: true });

if (!fs.existsSync(dataFile)) {
  fs.writeFileSync(dataFile, "[]", "utf8");
}

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ---------- Google Drive ----------
let drive = null;
let driveDataFileId = null;

function usarGoogleDrive() {
  return Boolean(
    GOOGLE_DRIVE_FOLDER_ID &&
    GOOGLE_OAUTH_CLIENT_ID &&
    GOOGLE_OAUTH_CLIENT_SECRET &&
    GOOGLE_OAUTH_REFRESH_TOKEN
  );
}

function crearDriveClient() {
  if (!usarGoogleDrive()) {
    console.log("Google Drive OAuth no configurado. Se usará almacenamiento local temporal.");
    return null;
  }

  const oauth2Client = new google.auth.OAuth2(
    GOOGLE_OAUTH_CLIENT_ID,
    GOOGLE_OAUTH_CLIENT_SECRET,
    "https://developers.google.com/oauthplayground"
  );

  oauth2Client.setCredentials({
    refresh_token: GOOGLE_OAUTH_REFRESH_TOKEN
  });

  return google.drive({
    version: "v3",
    auth: oauth2Client
  });
}

async function buscarArchivoDrive(nombre) {
  if (!drive) return null;

  const res = await drive.files.list({
    q: `'${GOOGLE_DRIVE_FOLDER_ID}' in parents and name='${nombre}' and trashed=false`,
    fields: "files(id, name)",
    spaces: "drive"
  });

  return res.data.files && res.data.files.length > 0 ? res.data.files[0] : null;
}

async function inicializarDatosDesdeDrive() {
  drive = crearDriveClient();

  if (!drive) return;

  const archivo = await buscarArchivoDrive("certificados.json");

  if (!archivo) {
    const contenidoInicial = "[]";

    const creado = await drive.files.create({
      requestBody: {
        name: "certificados.json",
        parents: [GOOGLE_DRIVE_FOLDER_ID],
        mimeType: "application/json"
      },
      media: {
        mimeType: "application/json",
        body: require("stream").Readable.from([contenidoInicial])
      },
      fields: "id"
    });

    driveDataFileId = creado.data.id;
    fs.writeFileSync(dataFile, contenidoInicial, "utf8");
    console.log("certificados.json creado en Google Drive.");
    return;
  }

  driveDataFileId = archivo.id;

  const res = await drive.files.get(
    { fileId: driveDataFileId, alt: "media" },
    { responseType: "stream" }
  );

  const chunks = [];

  await new Promise((resolve, reject) => {
    res.data.on("data", chunk => chunks.push(chunk));
    res.data.on("end", resolve);
    res.data.on("error", reject);
  });

  const contenido = Buffer.concat(chunks).toString("utf8").trim() || "[]";
  fs.writeFileSync(dataFile, contenido, "utf8");

  console.log("certificados.json descargado desde Google Drive.");
}

async function subirPdfADrive(rutaLocal, nombreArchivo) {
  if (!drive) {
    return {
      driveFileId: null,
      driveFileName: nombreArchivo
    };
  }

  const creado = await drive.files.create({
    requestBody: {
      name: nombreArchivo,
      parents: [GOOGLE_DRIVE_FOLDER_ID],
      mimeType: "application/pdf"
    },
    media: {
      mimeType: "application/pdf",
      body: fs.createReadStream(rutaLocal)
    },
    fields: "id, name"
  });

  return {
    driveFileId: creado.data.id,
    driveFileName: creado.data.name
  };
}

async function guardarDatosEnDrive() {
  if (!drive || !driveDataFileId) return;

  const contenido = fs.readFileSync(dataFile, "utf8");

  await drive.files.update({
    fileId: driveDataFileId,
    media: {
      mimeType: "application/json",
      body: require("stream").Readable.from([contenido])
    }
  });
}

async function eliminarArchivoDrive(fileId) {
  if (!drive || !fileId) return;

  try {
    await drive.files.delete({ fileId });
  } catch (error) {
    console.error("No se pudo eliminar archivo de Drive:", error.message);
  }
}

// ---------- Utilidades ----------
function leerCertificados() {
  try {
    if (!fs.existsSync(dataFile)) return [];
    const contenido = fs.readFileSync(dataFile, "utf8").trim();
    if (!contenido) return [];
    return JSON.parse(contenido);
  } catch (error) {
    console.error("Error leyendo certificados.json:", error);
    return [];
  }
}

async function guardarCertificados(data) {
  fs.writeFileSync(dataFile, JSON.stringify(data, null, 2), "utf8");
  await guardarDatosEnDrive();
}

function limpiarTexto(texto) {
  return String(texto || "")
    .trim()
    .replace(/[<>]/g, "");
}

function limpiarNombreArchivo(nombre) {
  return String(nombre || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function limpiarCodigo(codigo) {
  return String(codigo || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]/g, "-")
    .replace(/-+/g, "-");
}

function generarCodigo() {
  return "CERT-" + crypto.randomBytes(4).toString("hex").toUpperCase();
}

function requireAdmin(req, res, next) {
  const auth = req.headers.authorization || "";
  const [type, credentials] = auth.split(" ");

  if (type === "Basic" && credentials) {
    const [user, password] = Buffer.from(credentials, "base64").toString().split(":");

    if (user === ADMIN_USER && password === ADMIN_PASSWORD) {
      return next();
    }
  }

  res.setHeader("WWW-Authenticate", 'Basic realm="Panel de certificados"');
  return res.status(401).send("Acceso restringido.");
}

// ---------- Subida temporal ----------
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, tempDir);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    const base = path.basename(file.originalname, ext);
    const nombreSeguro = limpiarNombreArchivo(base) || "certificado";
    cb(null, Date.now() + "_" + nombreSeguro + ext);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: 30 * 1024 * 1024
  },
  fileFilter: function (req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();

    if (ext !== ".pdf") {
      return cb(new Error("Solo se permiten archivos PDF."));
    }

    cb(null, true);
  }
});

// ---------- Rutas públicas ----------
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "inicio.html"));
});

app.get("/buscar", (req, res) => {
  const codigo = limpiarCodigo(req.query.codigo || "");

  if (!codigo) return res.redirect("/");

  const certificados = leerCertificados();
  const cert = certificados.find(c => c.codigo.toUpperCase() === codigo);

  if (!cert) {
    return res.status(404).send(paginaPublica(null, "No se encontró un certificado con ese código."));
  }

  res.send(paginaPublica(cert));
});

app.get("/certificado/:codigo", (req, res) => {
  const codigo = limpiarCodigo(req.params.codigo);
  const certificados = leerCertificados();
  const cert = certificados.find(c => c.codigo.toUpperCase() === codigo);

  if (!cert) {
    return res.status(404).send(paginaPublica(null, "Certificado no encontrado o código inválido."));
  }

  res.send(paginaPublica(cert));
});

app.get("/qr/:codigo", async (req, res) => {
  const codigo = limpiarCodigo(req.params.codigo);
  const urlPublica = `${BASE_URL}/pdf/${codigo}`;

  try {
    const buffer = await QRCode.toBuffer(urlPublica, {
      width: 900,
      margin: 2
    });

    res.setHeader("Content-Type", "image/png");
    res.setHeader("Content-Disposition", `inline; filename="${codigo}.png"`);
    res.send(buffer);
  } catch (error) {
    console.error("Error generando QR:", error);
    res.status(500).send("No se pudo generar el QR.");
  }
});

app.get("/descargar-qr/:codigo", async (req, res) => {
  const codigo = limpiarCodigo(req.params.codigo);
  const urlPublica = `${BASE_URL}/pdf/${codigo}`;

  try {
    const buffer = await QRCode.toBuffer(urlPublica, {
      width: 900,
      margin: 2
    });

    res.setHeader("Content-Type", "image/png");
    res.setHeader("Content-Disposition", `attachment; filename="${codigo}_QR.png"`);
    res.send(buffer);
  } catch (error) {
    console.error("Error descargando QR:", error);
    res.status(500).send("No se pudo descargar el QR.");
  }
});

app.get("/pdf/:codigo", async (req, res) => {
  const codigo = limpiarCodigo(req.params.codigo);
  const certificados = leerCertificados();
  const cert = certificados.find(c => c.codigo.toUpperCase() === codigo);

  if (!cert) {
    return res.status(404).send("Certificado no encontrado.");
  }

  try {
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${cert.codigo}_${limpiarNombreArchivo(cert.nombre)}.pdf"`
    );

    if (drive && cert.driveFileId) {
      const driveRes = await drive.files.get(
        { fileId: cert.driveFileId, alt: "media" },
        { responseType: "stream" }
      );

      driveRes.data
        .on("error", error => {
          console.error("Error leyendo PDF desde Drive:", error);
          if (!res.headersSent) res.status(500).send("Error leyendo PDF desde Google Drive.");
        })
        .pipe(res);

      return;
    }

    return res.status(404).send("El PDF no tiene archivo guardado en Google Drive.");
  } catch (error) {
    console.error("Error abriendo PDF:", error);
    res.status(500).send("Error abriendo PDF: " + error.message);
  }
});

app.get("/descargar/:codigo", async (req, res) => {
  const codigo = limpiarCodigo(req.params.codigo);
  const certificados = leerCertificados();
  const cert = certificados.find(c => c.codigo.toUpperCase() === codigo);

  if (!cert) {
    return res.status(404).send("Certificado no encontrado.");
  }

  try {
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${cert.codigo}_${limpiarNombreArchivo(cert.nombre)}.pdf"`
    );

    if (drive && cert.driveFileId) {
      const driveRes = await drive.files.get(
        { fileId: cert.driveFileId, alt: "media" },
        { responseType: "stream" }
      );

      driveRes.data.pipe(res);
      return;
    }

    return res.status(404).send("El PDF no tiene archivo guardado en Google Drive.");
  } catch (error) {
    console.error("Error descargando PDF:", error);
    res.status(500).send("Error descargando PDF: " + error.message);
  }
});

// ---------- Panel privado ----------
app.get("/admin", requireAdmin, (req, res) => {
  const certificados = leerCertificados();
  res.send(paginaAdmin(certificados));
});

app.post("/admin/subir", requireAdmin, (req, res) => {
  upload.single("pdf")(req, res, async function (err) {
    let rutaTemporal = "";

    try {
      if (err) {
        return res.status(400).send("Error al subir PDF: " + err.message);
      }

      const nombre = limpiarTexto(req.body.nombre);
      const dni = limpiarTexto(req.body.dni);
      const curso = limpiarTexto(req.body.curso);
      const fecha = limpiarTexto(req.body.fecha);
      const horas = limpiarTexto(req.body.horas);
      const institucion = limpiarTexto(req.body.institucion);

      if (!nombre) return res.status(400).send("Falta el nombre completo.");
      if (!curso) return res.status(400).send("Falta el curso.");
      if (!fecha) return res.status(400).send("Falta la fecha de emisión.");

      if (!req.file) {
        return res.status(400).send("No llegó el PDF. Revisa que hayas seleccionado un archivo PDF.");
      }

      rutaTemporal = req.file.path;

      const certificados = leerCertificados();

      let codigo = limpiarCodigo(req.body.codigo || "");
      if (!codigo) codigo = generarCodigo();

      const existe = certificados.some(c => c.codigo.toUpperCase() === codigo);

      if (existe) {
        if (fs.existsSync(rutaTemporal)) fs.unlinkSync(rutaTemporal);
        return res.status(400).send("Ese código ya existe. Usa otro código.");
      }

      const nombrePdfDrive = `${codigo}_${limpiarNombreArchivo(nombre)}.pdf`;

      const archivoDrive = await subirPdfADrive(rutaTemporal, nombrePdfDrive);

      if (fs.existsSync(rutaTemporal)) {
        fs.unlinkSync(rutaTemporal);
      }

      const urlPublica = `${BASE_URL}/pdf/${codigo}`;

      const nuevo = {
        codigo,
        nombre,
        dni,
        curso,
        fecha,
        horas,
        institucion,
        driveFileId: archivoDrive.driveFileId,
        driveFileName: archivoDrive.driveFileName,
        urlPublica,
        creadoEn: new Date().toISOString()
      };

      certificados.unshift(nuevo);
      await guardarCertificados(certificados);

      res.redirect("/admin");
    } catch (error) {
      console.error("Error al subir certificado:", error);

      if (rutaTemporal && fs.existsSync(rutaTemporal)) {
        fs.unlinkSync(rutaTemporal);
      }

      res.status(500).send("Error al subir certificado: " + error.message);
    }
  });
});

app.post("/admin/eliminar/:codigo", requireAdmin, async (req, res) => {
  const codigo = limpiarCodigo(req.params.codigo);
  let certificados = leerCertificados();
  const cert = certificados.find(c => c.codigo.toUpperCase() === codigo);

  if (cert) {
    await eliminarArchivoDrive(cert.driveFileId);
    certificados = certificados.filter(c => c.codigo.toUpperCase() !== codigo);
    await guardarCertificados(certificados);
  }

  res.redirect("/admin");
});

// ---------- Plantillas HTML ----------
function paginaPublica(cert, error = "") {
  if (!cert) {
    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Certificado no encontrado</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <main class="contenedor">
    <section class="tarjeta centro">
      <h1>Certificado no encontrado</h1>
      <p>${error}</p>
      <a class="boton" href="/">Volver</a>
    </section>
  </main>
</body>
</html>`;
  }

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Verificación de certificado</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <main class="contenedor">
    <section class="hero">
      <p class="etiqueta">Verificación oficial</p>
      <h1>Certificado válido</h1>
      <p>Este certificado se encuentra registrado en el sistema.</p>
    </section>

    <section class="tarjeta certificado-publico">
      <div>
        <h2>${cert.nombre}</h2>
        <p><strong>Curso:</strong> ${cert.curso}</p>
        <p><strong>Código:</strong> ${cert.codigo}</p>
        ${cert.dni ? `<p><strong>DNI:</strong> ${cert.dni}</p>` : ""}
        <p><strong>Fecha de emisión:</strong> ${cert.fecha}</p>
        ${cert.horas ? `<p><strong>Horas:</strong> ${cert.horas}</p>` : ""}
        ${cert.institucion ? `<p><strong>Institución:</strong> ${cert.institucion}</p>` : ""}
        <a class="boton" href="/pdf/${cert.codigo}" target="_blank">Abrir certificado PDF</a>
        <a class="boton secundario" href="/descargar/${cert.codigo}">Descargar certificado PDF</a>
      </div>

      <div class="qr-box">
        <img src="/qr/${cert.codigo}" alt="Código QR del certificado">
        <a class="boton secundario" href="/descargar-qr/${cert.codigo}">Descargar QR</a>
      </div>
    </section>
  </main>
</body>
</html>`;
}

function paginaAdmin(certificados) {
  const filas = certificados.map(cert => `
    <tr>
      <td><strong>${cert.codigo}</strong></td>
      <td>${cert.nombre}</td>
      <td>${cert.curso}</td>
      <td>${cert.fecha}</td>
      <td>
        <a href="/pdf/${cert.codigo}" target="_blank">Abrir PDF</a>
        <a href="/certificado/${cert.codigo}" target="_blank">Verificación</a>
        <a href="/descargar/${cert.codigo}">Descargar</a>
        <a href="/descargar-qr/${cert.codigo}">QR</a>
        <form method="POST" action="/admin/eliminar/${cert.codigo}" onsubmit="return confirm('¿Eliminar certificado?')" style="display:inline;">
          <button class="mini peligro" type="submit">Eliminar</button>
        </form>
      </td>
    </tr>
  `).join("");

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Panel de certificados</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <main class="contenedor">
    <section class="hero">
      <img class="logo-principal" src="/logo.png" alt="Logo">
      <p class="etiqueta">UNA PUNO</p>
      <h1>ING. TOPOGRÁFICA Y AGRIMENSURA UNA - PUNO</h1>
      <p>CIPROASIG.</p>
    </section>

    <section class="tarjeta">
      <h2>Registrar nuevo certificado</h2>

      <form class="formulario-grid" action="/admin/subir" method="POST" enctype="multipart/form-data">
        <label>Nombre completo *
          <input name="nombre" required placeholder="Ejemplo: Juan Pérez">
        </label>

        <label>DNI / Documento
          <input name="dni" placeholder="Ejemplo: 12345678">
        </label>

        <label>Curso *
          <input name="curso" required placeholder="Ejemplo: ISTRAM-BIM aplicado a infraestructura vial">
        </label>

        <label>Fecha de emisión *
          <input name="fecha" required placeholder="Ejemplo: 14 de junio de 2026">
        </label>

        <label>Horas académicas
          <input name="horas" placeholder="Ejemplo: 120 horas">
        </label>

        <label>Institución
          <input name="institucion" placeholder="Ejemplo: Centro de capacitación">
        </label>

        <label>Código personalizado
          <input name="codigo" placeholder="Opcional. Ejemplo: CERT-2026-001">
        </label>

        <label>Certificado PDF *
          <input type="file" name="pdf" accept=".pdf,application/pdf" required>
        </label>

        <button type="submit">Subir certificado y generar QR directo al PDF</button>
      </form>
    </section>

    <section class="tarjeta">
      <h2>Certificados registrados</h2>

      <div class="tabla-scroll">
        <table>
          <thead>
            <tr>
              <th>Código</th>
              <th>Nombre</th>
              <th>Curso</th>
              <th>Fecha</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            ${filas || `<tr><td colspan="5">Todavía no hay certificados registrados.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
  </main>
</body>
</html>`;
}

app.use((err, req, res, next) => {
  console.error("Error general:", err);
  res.status(400).send(err.message || "Ocurrió un error.");
});

inicializarDatosDesdeDrive()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Servidor iniciado en puerto ${PORT}`);
      console.log(`Panel: ${BASE_URL}/admin`);
      console.log(`URL usada para QR: ${BASE_URL}`);
      console.log(`Google Drive: ${drive ? "ACTIVADO" : "NO ACTIVADO"}`);
    });
  })
  .catch(error => {
    console.error("Error iniciando sistema:", error);
    process.exit(1);
  });