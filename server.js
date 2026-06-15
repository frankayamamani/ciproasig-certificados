const express = require("express");
const multer = require("multer");
const QRCode = require("qrcode");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

// Este enlace será usado para generar los QR.
// Cuando esté publicado, los QR saldrán así:
// https://vriunap.pe/ciproasig-certificados/pdf/CODIGO
const BASE_URL = process.env.BASE_URL || "https://vriunap.pe/ciproasig-certificados";

// Usuario y contraseña del panel privado.
const ADMIN_USER = process.env.ADMIN_USER || "unapuno";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "123456";

// Carpetas y archivo de datos
const dataDir = path.join(__dirname, "data");
const dataFile = path.join(dataDir, "certificados.json");
const certDir = path.join(__dirname, "uploads", "certificados");
const qrDir = path.join(__dirname, "uploads", "qr");

// Crear carpetas necesarias si no existen
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(certDir, { recursive: true });
fs.mkdirSync(qrDir, { recursive: true });

// Crear archivo de datos si no existe
if (!fs.existsSync(dataFile)) {
  fs.writeFileSync(dataFile, "[]", "utf8");
}

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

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

function guardarCertificados(data) {
  fs.writeFileSync(dataFile, JSON.stringify(data, null, 2), "utf8");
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

// ---------- Subida de PDFs ----------
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, certDir);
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

app.get("/descargar/:codigo", (req, res) => {
  const codigo = limpiarCodigo(req.params.codigo);
  const certificados = leerCertificados();
  const cert = certificados.find(c => c.codigo.toUpperCase() === codigo);

  if (!cert) {
    return res.status(404).send("Certificado no encontrado.");
  }

  const pdfPath = path.join(certDir, cert.archivoPdf);

  if (!fs.existsSync(pdfPath)) {
    return res.status(404).send("El archivo PDF no existe en el servidor.");
  }

  const nombreDescarga = `${cert.codigo}_${limpiarNombreArchivo(cert.nombre)}.pdf`;
  res.download(pdfPath, nombreDescarga);
});

app.get("/pdf/:codigo", (req, res) => {
  const codigo = limpiarCodigo(req.params.codigo);
  const certificados = leerCertificados();
  const cert = certificados.find(c => c.codigo.toUpperCase() === codigo);

  if (!cert) {
    return res.status(404).send("Certificado no encontrado.");
  }

  const pdfPath = path.join(certDir, cert.archivoPdf);

  if (!fs.existsSync(pdfPath)) {
    return res.status(404).send("El archivo PDF no existe en el servidor.");
  }

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `inline; filename="${cert.codigo}_${limpiarNombreArchivo(cert.nombre)}.pdf"`
  );

  res.sendFile(pdfPath);
});

// ---------- Panel privado ----------
app.get("/admin", requireAdmin, (req, res) => {
  const certificados = leerCertificados();
  res.send(paginaAdmin(certificados));
});

// Ruta corregida para subir PDF
app.post("/admin/subir", requireAdmin, (req, res) => {
  upload.single("pdf")(req, res, async function (err) {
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

      if (!nombre) {
        return res.status(400).send("Falta el nombre completo.");
      }

      if (!curso) {
        return res.status(400).send("Falta el curso.");
      }

      if (!fecha) {
        return res.status(400).send("Falta la fecha de emisión.");
      }

      if (!req.file) {
        return res.status(400).send("No llegó el PDF. Revisa que hayas seleccionado un archivo PDF.");
      }

      const certificados = leerCertificados();

      let codigo = limpiarCodigo(req.body.codigo || "");

      if (!codigo) {
        codigo = generarCodigo();
      }

      const existe = certificados.some(c => c.codigo.toUpperCase() === codigo);

      if (existe) {
        // Si el código ya existe, borramos el PDF recién subido para no dejar basura
        const pdfSubido = path.join(certDir, req.file.filename);
        if (fs.existsSync(pdfSubido)) fs.unlinkSync(pdfSubido);

        return res.status(400).send("Ese código ya existe. Usa otro código.");
      }

      const urlPublica = `${BASE_URL}/pdf/${codigo}`;
      const qrFile = `${codigo}.png`;
      const qrPath = path.join(qrDir, qrFile);

      await QRCode.toFile(qrPath, urlPublica, {
        width: 900,
        margin: 2
      });

      const nuevo = {
        codigo,
        nombre,
        dni,
        curso,
        fecha,
        horas,
        institucion,
        archivoPdf: req.file.filename,
        qr: qrFile,
        urlPublica,
        creadoEn: new Date().toISOString()
      };

      certificados.unshift(nuevo);
      guardarCertificados(certificados);

      res.redirect("/admin");
    } catch (error) {
      console.error("Error al subir certificado:", error);
      res.status(500).send("Error al subir certificado: " + error.message);
    }
  });
});

app.post("/admin/eliminar/:codigo", requireAdmin, (req, res) => {
  const codigo = limpiarCodigo(req.params.codigo);
  let certificados = leerCertificados();
  const cert = certificados.find(c => c.codigo.toUpperCase() === codigo);

  if (cert) {
    const pdfPath = path.join(certDir, cert.archivoPdf);
    const qrPath = path.join(qrDir, cert.qr);

    if (fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);
    if (fs.existsSync(qrPath)) fs.unlinkSync(qrPath);

    certificados = certificados.filter(c => c.codigo.toUpperCase() !== codigo);
    guardarCertificados(certificados);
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
        <a class="boton" href="/descargar/${cert.codigo}">Descargar certificado PDF</a>
      </div>

      <div class="qr-box">
        <img src="/uploads/qr/${cert.qr}" alt="Código QR del certificado">
        <a class="boton secundario" href="/uploads/qr/${cert.qr}" download>Descargar QR</a>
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
        <a href="/uploads/qr/${cert.qr}" download>QR</a>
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

app.listen(PORT, () => {
  console.log(`Servidor local iniciado en http://localhost:${PORT}`);
  console.log(`Panel local: http://localhost:${PORT}/admin`);
  console.log(`URL usada para QR: ${BASE_URL}`);
  console.log(`Usuario: ${ADMIN_USER}`);
  console.log(`Contraseña: ${ADMIN_PASSWORD}`);
});
