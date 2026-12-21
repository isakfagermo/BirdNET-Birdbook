import { Link } from "react-router";
import { useTranslation } from "react-i18next";

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="py-16 text-center">
      <h1 className="text-[2rem] font-semibold">{t("notFound.title")}</h1>
      <p className="mt-2 text-ink-muted">{t("notFound.body")}</p>
      <Link to="/" className="mt-6 inline-flex min-h-12 items-center rounded-xl bg-primary px-5 font-medium text-primary-ink">
        {t("notFound.home")}
      </Link>
    </div>
  );
}
